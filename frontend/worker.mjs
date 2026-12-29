import app from "./.open-next/worker.js";

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.hostname === "velorum.0ai.run" && url.protocol === "http:") {
      url.protocol = "https:";
      url.port = "";
      return Response.redirect(url.href, 308);
    }
    return app.fetch(request, env, ctx);
  },
};
