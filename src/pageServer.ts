/**
 * The status page on a port of its own (the statusPagePort setting), for a reverse proxy on the
 * same computer. Matterbridge serves the page too, but gives it data only while its main page is
 * open and signed in.
 *
 * There is no login here, so it listens on 127.0.0.1 only: who may see the page is up to the proxy.
 * It is read-only, and serves nothing but the files the page was built to and the page's reads.
 *
 * @file pageServer.ts
 * @license Apache-2.0
 */

import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import path from 'node:path';

const PAGE = path.join(import.meta.dirname, '..', 'apps', 'frontend', 'build');
const TYPES : Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const HEADERS = {
  // The page's styles are made while it runs (Emotion), and its maps are data: pictures.
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; " +
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

/** Answers one of the page's reads; undefined if there is no such thing. As the plugin's onFetch. */
export type PageRead = (path : string, query : Record<string, string>) => Promise<unknown>;

/** The port in the settings, undefined for none, or what is wrong with it. */
export function pagePort(setting : unknown) : number | undefined | string {
  if( setting === undefined || setting === null || setting === '' || Number(setting) === 0 ) {
    return undefined;
  }
  const port = Number(setting);
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : `Status page port must be 0 (off) or 1024 to 65535, not ${JSON.stringify(setting)}`;
}

/** Every file of the page by its address, so that no request can name any other file. */
function pageFiles() : Map<string, { type : string, data : Buffer }> {
  const files = new Map<string, { type : string, data : Buffer }>();
  for( const entry of readdirSync(PAGE, { recursive: true, withFileTypes: true }) ) {
    const type = TYPES[path.extname(entry.name)];
    if( entry.isFile() && type !== undefined ) {
      const file = path.join(entry.parentPath, entry.name);
      files.set(`/${path.relative(PAGE, file).split(path.sep).join('/')}`, { type, data: readFileSync(file) });
    }
  }
  const index = files.get('/index.html');
  if( index === undefined ) {
    throw new Error('the page is missing from this installation');
  }
  return files.set('/', index);
}

/** Starts it; rejects if the port can't be used. "failed" is told when a read goes wrong. */
export async function startPageServer(port : number, read : PageRead, failed : (error : unknown) => void) : Promise<Server> {
  const files = pageFiles();
  const answer = (res : ServerResponse, status : number, type : string, data : Buffer | string, cache = 'no-store') => {
    res.writeHead(status, { ...HEADERS, 'Content-Type': type, 'Content-Length': Buffer.byteLength(data), 'Cache-Control': cache });
    res.end(res.req.method === 'HEAD' ? undefined : data);
  };
  const say = (res : ServerResponse, status : number, text : string) => answer(res, status, 'text/plain; charset=utf-8', `${text}\n`);

  const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000, connectionsCheckingInterval: 5_000, maxHeaderSize: 16_384 }, (req, res) => {
    if( req.method !== 'GET' && req.method !== 'HEAD' ) {
      res.setHeader('Allow', 'GET, HEAD');
      say(res, 405, 'This page is read-only');
      return;
    }
    const [address = '', search = ''] = (req.url ?? '').split('?', 2);
    const file = files.get(address);
    if( file !== undefined ) {
      // The names of the files under assets/ change with what is in them.
      answer(res, 200, file.type, file.data, address.startsWith('/assets/') ? 'private, max-age=31536000, immutable' : 'no-cache');
      return;
    }
    if( !address.startsWith('/api/') || req.method === 'HEAD' ) {
      say(res, 404, 'Not found');
      return;
    }
    read(address.slice('/api/'.length), Object.fromEntries(new URLSearchParams(search))).then((found) => {
      if( found === undefined ) {
        say(res, 404, 'Not found');
      } else {
        answer(res, 200, 'application/json; charset=utf-8', JSON.stringify(found));
      }
    }).catch((error : unknown) => {
      failed(error);
      if( !res.headersSent ) {
        say(res, 500, 'The plugin could not answer');
      }
    });
  });
  server.maxConnections = 64;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      server.on('error', failed);
      resolve();
    });
  });
  return server;
}

/** Stops it at once, also with requests under way, so that the port is free for the next start. */
export async function stopPageServer(server : Server) {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}
