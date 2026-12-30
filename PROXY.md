# A fixed upstream for a Blood worker

Use a reverse proxy when the application owns both the public route and the choice of upstream. Construct `plasma.FetchProxy.new(target, public_origin, options)` once from trusted configuration and retain the result on the worker. Supply a serialised HTTP or HTTPS public origin such as `https://shop.example`. Keep host authorisation and access checks at the public route.

The native implementation uses the same pinned `http` package as the runtime. Give the app a direct dependency on that package with the same grants as in [the runtime manifest](runtime/package.blood). Provide `plasma.ProxyTransport` with `std.sys.Host` and `std.tasks.PoolTasks` at the host root. The live provider requires HTTPS and public addresses. The [executable example](tests/proxy.blood.in) uses a separate, literal loopback provider in a disposable test. Keep that provider confined to tests.

## Dispatch a request

1. Mount a worker with the proxy and grant it `http.Client` and `std.tasks.Tasks`. Pass the incoming request and the worker's cancellation predicate to `proxy.forward(req, cancelled)`. Return the successful response. Map a transport error to a generic 502 without exposing the upstream or the error to the client.
2. The configured path is a prefix. An upstream ending in `/api/` receives `/api/album` for a request to `/album`. A request query replaces the configured query. A double slash in the path stays on the configured host. Invalid dot segments, unsupported methods and GET or HEAD bodies fail before dispatch.
3. The default operation is one buffered hop with a 30 second timeout and an 8 MiB response limit. Set `timeout_ms` and `max_response_bytes` on `plasma.ProxyOptions` to adjust these. A redirect returns to the client. The proxy never resends a write. On disconnect, the worker cancels its own outbound task and joins it.
4. Use `prepare` and `receive` separately for an application-owned transport. Both directions remove connection-specific fields. The native server controls framing and regenerates body lengths. The default accepts raw bytes. Set `decoded` to true in `receive` only after the transport has decoded a content coding.

## Choose the trust policy

By default the proxy drops incoming `Forwarded`, `X-Forwarded-*`, `Cookie` and `Authorization`. Use `forwarding: .Rebuild` to send the configured public host, protocol and port. Reserve `.KeepTrusted` for traffic already normalised at a trusted boundary. `forward_credentials: true` is a separate decision and permits the upstream to receive the application's credentials. Never accept a client-supplied upstream URL.

Upstream Set-Cookie lines retain individual boundaries. Domain and path attributes are rewritten for the public site and the mounted path. Set `rewrite_cookie_domain` or `rewrite_cookie_path` to false to disable the corresponding change. Only route to services trusted to set cookies on this origin.

Run `python -B tests/proxy.py` with the [comparison dependencies](CONTRIBUTING.md). It compares 140 exchanges in trusted mode, checks 35 restrictive defaults separately and runs 33 live loopback requests. The [Fetch adapter](MODULES.md) additionally supports streaming and per-call redirect modes. Its credential policy differs from the native worker. Keep the streaming and buffered limits in mind when choosing an adapter.
