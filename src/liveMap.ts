/**
 * The map of the running clean: puts together what py_helpers/getVacuumLiveMap.py (the floor, and
 * the path as Wyze last had it, renewed rarely) and py_helpers/getVacuumPosition.py (where the
 * vacuum is now) print. Coordinates are metres, y growing downwards.
 *
 * @file liveMap.ts
 * @license Apache-2.0
 */

import type { LiveMap, MapPoint } from './vacuumStatus.js';

interface PathPoint {
  at: MapPoint;
  /** False while the vacuum only drives somewhere: Wyze leaves that out of the path. */
  shown: boolean;
}

interface Position extends PathPoint {
  /** Wyze's count of positions in this clean. */
  pose: number;
  readAt: number;
}

export interface WyzeMap {
  picture: string;
  left: number;
  top: number;
  width: number;
  height: number;
  rooms: [string, number, number][];
  dock: MapPoint | null;
  clean: number;
  path: [number, number, 0 | 1][];
  pose: number;
  place: MapPoint | null;
  uploaded: number;
}

/** Positions read further apart than this aren't joined: the vacuum may have gone anywhere in between. */
export const JOIN_MS = 15_000;

export class LiveClean {
  private map : WyzeMap | undefined;
  private clean : number | undefined;   // the clean the positions are of, as Wyze numbers it
  private positions : Position[] = [];

  /** Takes the answer of getVacuumLiveMap.py. */
  setMap(text : string) {
    this.map = JSON.parse(text) as WyzeMap;
  }

  get hasMap() {
    return this.map !== undefined;
  }

  /** Takes the answer of getVacuumPosition.py. 'none': Wyze gave no position; 'new': the first one of another clean. */
  addPosition(text : string, now : number) : 'none' | 'new' | 'same' {
    const m = /^(-?[\d.]+):(-?[\d.]+):(\d+):(\d+):([01])$/.exec(text.trim());
    if( !m ) {
      return 'none';
    }
    const position = { at: [Number(m[1]), Number(m[2])] as MapPoint, pose: Number(m[3]), shown: m[5] === '1', readAt: now };
    const another = Number(m[4]) !== this.clean;
    if( another ) {
      this.clean = Number(m[4]);
      this.positions = [];
    }
    const last = this.positions.at(-1);
    if( last === undefined || position.pose > last.pose ) {
      this.positions.push(position);
    } else if( position.pose === last.pose ) {
      last.readAt = now;   // it hasn't moved
    }
    return another ? 'new' : 'same';
  }

  /** What the page gets; null without a map. */
  view() : LiveMap | null {
    if( this.map === undefined ) {
      return null;
    }
    const { picture, left, top, width, height, rooms, dock } = this.map;
    // The map can still hold the path of the clean before.
    const ours = this.clean === undefined || this.map.clean === this.clean;
    const lines : MapPoint[][] = [];
    let before : PathPoint | undefined;
    const add = (point : PathPoint, joined : boolean) => {
      if( point.shown ) {
        if( joined && before?.shown ) {
          lines.at(-1)?.push(point.at);
        } else {
          lines.push([point.at]);
        }
      }
      before = point;
    };
    for( const [x, y, shown] of ours ? this.map.path : [] ) {
      add({ at: [x, y], shown: shown === 1 }, true);
    }
    const known = ours && this.map.path.length > 0 ? this.map.pose : -1;
    let previous : Position | undefined;
    for( const position of this.positions ) {
      if( position.pose > known ) {
        add(position, previous !== undefined && position.readAt - previous.readAt <= JOIN_MS);
      }
      previous = position;
    }
    const last = this.positions.at(-1);
    const place = ours ? this.map.place : null;
    const vacuum = last !== undefined && (place === null || last.pose >= this.map.pose) ? { at: last.at, seenAt: last.readAt }
      : place !== null ? { at: place, seenAt: this.map.uploaded * 1000 } : null;
    return { picture, left, top, width, height, dock, vacuum, rooms: rooms.map(([name, x, y]) => ({ name, at: [x, y] })), path: lines.filter((l) => l.length > 1) };
  }
}
