import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';

export interface LocalService {
  readonly address: string;
  close(): Promise<void>;
}

async function serve(
  handler: (request: IncomingMessage, response: ServerResponse, address: string) => void,
): Promise<LocalService> {
  let address = '';
  const server: Server = createServer((request, response) => {
    handler(request, response, address);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    address,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
}

function tarHeader(name: string, size: number): Buffer {
  const header = Buffer.alloc(512);
  header.write(name, 0, 100);
  header.write('0000644\0', 100);
  header.write('0000000\0', 108);
  header.write('0000000\0', 116);
  header.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  header.write('00000000000\0', 136);
  header.write('        ', 148);
  header.write('0', 156);
  header.write('ustar\0' + '00', 257);
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148);
  return header;
}

/** Packs files the way `npm pack` does: gzipped tar below "package/". */
export function packageArchive(files: Readonly<Record<string, string>>): Buffer {
  const parts: Buffer[] = [];
  for (const [name, content] of Object.entries(files)) {
    const body = Buffer.from(content);
    parts.push(tarHeader(`package/${name}`, body.length), body);
    parts.push(Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  parts.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(parts));
}

/** A package registry that knows one package in the given versions. */
export function startRegistry(
  name: string,
  versions: Readonly<Record<string, Buffer>>,
): Promise<LocalService> {
  return serve((request, response, address) => {
    const [, requestedName, version] = (request.url ?? '').split('/');
    const archive = version === undefined ? undefined : versions[version];
    if (requestedName === 'archives' && archive !== undefined) {
      response.end(archive);
    } else if (requestedName === name && version !== undefined && archive !== undefined) {
      response.setHeader('Content-Type', 'application/json');
      response.end(
        JSON.stringify({
          version,
          dist: {
            tarball: `${address}/archives/${version}`,
            integrity: `sha512-${createHash('sha512').update(archive).digest('base64')}`,
          },
        }),
      );
    } else {
      response.statusCode = 404;
      response.end('not found');
    }
  });
}

/**
 * A rendering server that speaks the Kroki protocol for one diagram type.
 * Its picture is 200 pixels wide, or as wide as a source with "width N" says.
 */
export function startRenderingServer(type: string): Promise<LocalService> {
  return serve((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const source = Buffer.concat(chunks).toString();
      if (request.method !== 'POST' || request.url !== `/${type}/svg`) {
        response.statusCode = 404;
        response.end('not found');
      } else if (source.includes('broken')) {
        response.statusCode = 400;
        response.end('Error 400: unexpected token (line: 2)');
      } else {
        const width = /\bwidth (\d+)/.exec(source)?.[1] ?? '200';
        response.setHeader('Content-Type', 'image/svg+xml');
        response.end(
          `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="40" viewBox="0 0 ${width} 40"><text y="20">server drew ${source.trim()}</text></svg>`,
        );
      }
    });
  });
}
