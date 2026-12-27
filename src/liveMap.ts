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
  /** When Wyze first gave it, and when it last did. */
  seenAt: number;
  readAt: number;
  /** Wyze's count started again in this clean. */
  restarted: boolean;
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
export const JOIN_MS = 10_000;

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
    const pose = Number(m[3]);
    const another = Number(m[4]) !== this.clean;
    if( another ) {
      this.clean = Number(m[4]);
      this.positions = [];
    }
    const last = this.positions.at(-1);
    if( pose === last?.pose ) {
      last.readAt = now;   // it hasn't moved, or this is an old answer: its place gets older on the page
    } else if( last === undefined || pose > last.pose || pose < last.pose / 2 ) {   // a little lower: an answer that came late
      this.positions.push({ at: [Number(m[1]), Number(m[2])], pose, shown: m[5] === '1', seenAt: now, readAt: now, restarted: last !== undefined && pose < last.pose });
    }
    return another ? 'new' : 'same';
  }

  /** What the page gets; null without a map. */
  view(now : number) : LiveMap | null {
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
    let known = ours && this.map.path.length > 0 ? this.map.pose : -1;
    let previous : Position | undefined;
    for( const position of this.positions ) {
      if( position.restarted ) {
        known = -1;
      }
      if( position.pose > known ) {
        add(position, !position.restarted && previous !== undefined && position.readAt - previous.readAt <= JOIN_MS);
      }
      previous = position;
    }
    const last = this.positions.at(-1);
    const place = ours ? this.map.place : null;
    const vacuum = last !== undefined && (place === null || known === -1 || last.pose >= known) ? { at: last.at, age: Math.max(0, now - last.seenAt) }
      : place !== null ? { at: place, age: this.map.uploaded > 0 ? Math.max(0, now - this.map.uploaded * 1000) : null } : null;
    return { picture, left, top, width, height, dock, vacuum, rooms: rooms.map(([name, x, y]) => ({ name, at: [x, y] })), path: lines.filter((l) => l.length > 1) };
  }
}
