import { execFile } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const host = '127.0.0.1';
const port = 8000;
const buildDirectory = new URL('../dist/', import.meta.url);
const contentTypes = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
};

export function createPreviewServer() {
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (request.headers.host !== `${host}:${server.address().port}`) {
      response.writeHead(400).end();
      return;
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }

    const pathname = request.url.split('?', 1)[0];
    const asset = pathname === '/' ? '/index.html' : pathname;
    const match = /^\/([a-z0-9][a-z0-9-]*\.(html|css|js|txt))$/.exec(asset);
    const model = asset === '/jpn.traineddata.gz';
    if (!match && !model) {
      response.writeHead(404).end();
      return;
    }

    try {
      const body = await readFile(new URL(model ? 'jpn.traineddata.gz' : match[1], buildDirectory));
      response.writeHead(200, {
        'Content-Type': model ? 'application/gzip' : contentTypes[match[2]],
        'Content-Length': body.length,
      }).end(request.method === 'HEAD' ? undefined : body);
    } catch (error) {
      response.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
    }
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await access(new URL('index.html', buildDirectory)).catch(() => {
    console.error('Missing dist/index.html. Extract the full trial ZIP, or run npm run build from the source checkout.');
    process.exit(1);
  });

  const url = `http://${host}:${port}/`;
  const server = createPreviewServer();
  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`Port ${port} is in use. Close the program using it before starting the FGO local trial.`);
    } else {
      console.error(error.message);
    }
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    console.log(`FGOスキル素材計算 ${url}`);
    console.log('Keep this window open while using the app. Press Ctrl+C to stop.');
    if (process.argv.includes('--open') && process.platform === 'win32') {
      execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], (error) => {
        if (error) console.error(`Open ${url} in your browser.`);
      });
    }
  });
}
