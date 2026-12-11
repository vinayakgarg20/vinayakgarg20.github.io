// A Parquet file read over HTTP by byte ranges. hyparquet sizes the file with a HEAD request, but
// GitHub Pages answers HEAD with the gzipped length while range requests come back unzipped, so
// every offset would land in the wrong place. A one-byte range request reports the real size in
// Content-Range, on any host, for the same one request.
import { asyncBufferFromUrl } from "../vendor/hyparquet.js";

export async function rangeFile(url, requestInit = {}) {
  const headers = new Headers(requestInit.headers);
  headers.set("Range", "bytes=0-0");
  const res = await fetch(url, { ...requestInit, headers });
  await res.arrayBuffer();
  const total = /\/(\d+)$/.exec(res.headers.get("Content-Range") || "");
  if (res.status !== 206 || !total) throw new Error(`${url}: the server didn't answer a range request (status ${res.status})`);
  return asyncBufferFromUrl({ url, byteLength: Number(total[1]), requestInit });
}
