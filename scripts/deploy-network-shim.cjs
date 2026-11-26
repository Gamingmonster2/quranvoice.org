// Preload for Wrangler deploys only.
//
// Wrangler sends Pages assets in ~40 MB base64 batches. On slower connections
// the upload endpoint can take longer than Node's default 300 s headers timeout,
// which surfaces as UND_ERR_HEADERS_TIMEOUT ("Failed to upload files...").
// Remove that client-side timeout; Wrangler keeps its own retry logic.
const { Agent, setGlobalDispatcher } = require('undici');

setGlobalDispatcher(new Agent({
  connectTimeout: 60_000,
  headersTimeout: 0,
  bodyTimeout: 0,
}));
