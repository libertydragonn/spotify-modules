const headers = Object.assign({}, ($request && $request.headers) || {});
for (const key of Object.keys(headers)) {
  if (/^if-none-match$/i.test(key)) delete headers[key];
}
$done({ headers });
