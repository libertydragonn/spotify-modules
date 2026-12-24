if (typeof $request === "undefined" || !$request || !$request.url) {
  $done({});
} else {
  let url = $request.url;
  url = url.replace(/^(https:\/\/(?:spclient\.wg|[\w-]+-spclient)\.spotify\.com):443\//, "$1/");
  url = url.replace(/([?&])platform=iphone(?=&|$)/, "$1platform=ipad");
  $done({ url });
}
