$done({
  response: {
    status: 200,
    headers: {
    "cache-control": "no-cache",
    "content-length": "0",
    "server-timing": "edge;dur=666",
    "strict-transport-security": "max-age=31536000",
    "x-content-type-options": "nosniff",
    "date": new Date().toUTCString(),
    "server": "envoy",
    "via": "HTTP/2 edgeproxy, 1.1 google"
    },
    body: ""
  }
});

