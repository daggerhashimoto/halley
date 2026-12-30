import app from "./.open-next/worker.js";

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    const isWww = url.hostname === "www.halley.finance";
    const appHost = url.hostname === "velorum.0ai.run" || url.hostname === "halley.finance";
    if (isWww || (appHost && url.protocol === "http:")) {
      if (isWww) url.hostname = "halley.finance";
      url.protocol = "https:";
      url.port = "";
      return Response.redirect(url.href, 308);
    }
    return app.fetch(request, env, ctx);
  },
};
