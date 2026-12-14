'use strict';

const zlib = require('node:zlib');

const COMPRESSIBLE = /^(?:text\/|application\/(?:json|javascript|xml|xhtml\+xml|manifest\+json)|image\/svg\+xml)/iu;

// Minimal gzip middleware: text responses are streamed through gzip, binary
// payloads (images, ACM downloads), Range responses and Socket.IO transport
// stay untouched.
function createCompressionMiddleware({ gzip = () => zlib.createGzip(), minimumBytes = 0 } = {}) {
  return function compressionMiddleware(request, response, next) {
    const accept = String(request.headers['accept-encoding'] || '');
    if (request.method === 'HEAD' || !/\bgzip\b/iu.test(accept) || String(request.path || '').startsWith('/socket.io/')) {
      next();
      return;
    }
    const originalWrite = response.write.bind(response);
    const originalEnd = response.end.bind(response);
    let stream = null;
    let written = 0;

    const compressible = () => {
      if (stream || response.getHeader('Content-Encoding')) return false;
      const type = String(response.getHeader('Content-Type') || '');
      if (!COMPRESSIBLE.test(type)) return false;
      if (response.statusCode === 206 || response.getHeader('Content-Range')) return false;
      return true;
    };
    const start = () => {
      stream = gzip();
      response.setHeader('Content-Encoding', 'gzip');
      response.setHeader('Vary', 'Accept-Encoding');
      response.removeHeader('Content-Length');
      stream.on('data', (chunk) => originalWrite(chunk));
      stream.on('end', () => originalEnd());
      // `send`/`pipe` wait for drain on the response; forward the gzip
      // stream's drain so a large file does not stall after the first chunk.
      stream.on('drain', () => response.emit('drain'));
      stream.on('error', () => { try { originalEnd(); } catch { /* closed */ } });
    };

    response.write = (chunk, encoding, callback) => {
      if (typeof encoding === 'function') { callback = encoding; encoding = undefined; }
      if (!stream && !compressible()) return originalWrite(chunk, encoding, callback);
      written += Buffer.byteLength(chunk);
      if (!stream && written < minimumBytes) return originalWrite(chunk, encoding, callback);
      if (!stream) start();
      return stream.write(chunk, encoding, callback);
    };

    response.end = (chunk, encoding, callback) => {
      if (typeof encoding === 'function') { callback = encoding; encoding = undefined; }
      if (stream) {
        stream.end(chunk, encoding, callback);
        return response;
      }
      if (chunk !== undefined && chunk !== null && compressible()) {
        written += Buffer.byteLength(chunk);
        if (written >= minimumBytes) {
          start();
          stream.end(chunk, encoding, callback);
          return response;
        }
      }
      return originalEnd(chunk, encoding, callback);
    };

    next();
  };
}

module.exports = { createCompressionMiddleware };
