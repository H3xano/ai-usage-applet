const GLib = imports.gi.GLib;

function detectSoupVersion(SoupModule) {
  if (SoupModule && typeof SoupModule.MAJOR_VERSION === 'number' && SoupModule.MAJOR_VERSION >= 3) {
    return 3;
  }
  return 2;
}

function createHttpClient(Soup) {
  const version = detectSoupVersion(Soup);
  const session = version === 3 ? new Soup.Session() : new Soup.SessionAsync();

  function send(method, url, headers, body) {
    return new Promise((resolve, reject) => {
      const msg = Soup.Message.new(method, url);
      const contentType = (headers && headers['Content-Type']) || 'application/json';

      if (version === 3) {
        const reqHeaders = msg.get_request_headers();
        for (const [k, v] of Object.entries(headers || {})) {
          reqHeaders.append(k, v);
        }
        if (body) {
          msg.set_request_body_from_bytes(contentType, new GLib.Bytes(new TextEncoder().encode(body)));
        }
        session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null, (sess, res) => {
          try {
            const bytes = session.send_and_read_finish(res);
            resolve({
              status: msg.get_status(),
              body: new TextDecoder('utf-8').decode(bytes.get_data()),
            });
          } catch (e) {
            reject(e);
          }
        });
      } else {
        for (const [k, v] of Object.entries(headers || {})) {
          msg.request_headers.append(k, v);
        }
        if (body) {
          msg.set_request(contentType, Soup.MemoryUse.COPY, body);
        }
        session.queue_message(msg, (sess, message) => {
          if (message.status_code >= 100 && message.status_code < 600) {
            resolve({ status: message.status_code, body: message.response_body.data });
          } else {
            reject(new Error(`request failed: ${message.status_code}`));
          }
        });
      }
    });
  }

  return {
    get: (url, headers) => send('GET', url, headers),
    post: (url, headers, body) => send('POST', url, headers, body),
  };
}

module.exports = { detectSoupVersion, createHttpClient };
