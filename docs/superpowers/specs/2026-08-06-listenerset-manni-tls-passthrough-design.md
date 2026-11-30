# Design (as-built): `manni.test.she-test.com` via ListenerSet + SSL-passthrough

Date: 2026-08-06
Status: **Implemented & verified**

## Goal

Expose the sub-sub-domain `manni.test.she-test.com` over HTTPS where the
`example-app-staging` namespace provisions **its own listener and its own TLS
certificate** on the shared kgateway Gateway — via a Gateway API `ListenerSet` —
without editing the central Gateway. TLS is terminated **inside kgateway by the
ListenerSet** (not at the edge). The purpose is to exercise/validate ListenerSet
functionality end-to-end.

> The hostname started as `www.test.she-test.com` and was changed to
> `manni.test.she-test.com` during implementation.

## Cluster topology (discovered during implementation)

The original design assumed traffic hits the kgateway Gateway directly. It does
not. The real edge is **ingress-nginx** (`ingress-internal`, class
`nginx-internal`, LB `172.18.0.100`). Public hosts reach kgateway only through a
bridge Ingress. So the naive "ListenerSet on the Gateway" never received traffic
(the first attempt returned an nginx 404 — proof the request never reached
Envoy). Two hops:

```
client → ingress-nginx (edge) → [Ingress bridge] → kgateway Service → Gateway/ListenerSet → HTTPRoute → backend
```

## Approach decision log

1. **ListenerSet with HTTPS listener, expecting direct Gateway traffic** —
   failed: nginx-ingress is the edge; request 404'd at nginx, never reached
   kgateway.
2. **Option A — plain HTTPRoute on the Gateway `http:80` listener**, host added
   to the terminating bridge Ingress (TLS at nginx). Worked, but does **not**
   exercise the ListenerSet (the whole point), so it was rejected for this task.
3. **Option B (shipped) — ListenerSet terminates TLS itself; nginx-ingress
   SSL-passthrough** forwards the raw TLS stream to kgateway by SNI. This
   genuinely tests "app namespace owns its listener + cert." Chosen.

## Correct GVK (verified against installed CRDs)

gateway-api **v1.6.1**, `config/crd/experimental`, CRD
`gateway.networking.k8s.io_listenersets.yaml`:

- `group: gateway.networking.k8s.io`
- `kind: ListenerSet`  (NOT the older `gateway.networking.x-k8s.io/v1alpha1`
  `XListenerSet`, which is not shipped in v1.6.1)
- `version: v1`

## Data flow (as-built)

```
browser → nginx-internal :443 (SSL-passthrough, NO termination)
        → kgateway "http" Service :443, selected by SNI=manni.test.she-test.com
        → Gateway "http" + ListenerSet "example-app" listener "manni-https"
          (TLS Terminate, cert app-staging-manni-tls)
        → HTTPRoute my-nginx-manni → Service my-nginx:80 → Deployment
```

The ListenerSet listener is keyed on port+protocol+hostname
(`443/HTTPS/manni.test.she-test.com`), distinct from the Gateway's own wildcard
`:443` listener; Envoy selects it by SNI and serves the app's cert.

## Components & parameters

### Gitops repo

1. **nginx-internal controller** — `argocd/helm-values/ingress-internal/values.yaml`
   - `controller.extraArgs.enable-ssl-passthrough: "true"` — **required** for the
     passthrough annotation to have any effect (off by default).
   - `controller.updateStrategy.type: Recreate` — **required** because the
     controller uses `hostPort` 80/443 and pins to a single `ingress=worker`
     node. A RollingUpdate surge deadlocks (new pod cannot bind hostPort while
     the old pod holds it). `Recreate` removes the old pod first. Trade-off: a
     few seconds of edge downtime on every controller change.

2. **Passthrough Ingress** — `argocd/cluster-config/api-gatway/gateways/http/ingress-manni-passthrough.yaml`
   ```yaml
   apiVersion: networking.k8s.io/v1
   kind: Ingress
   metadata:
     name: kgateway-manni-passthrough
     namespace: kgateway-system
     annotations:
       nginx.ingress.kubernetes.io/ssl-passthrough: "true"
       nginx.ingress.kubernetes.io/backend-protocol: "HTTPS"
   spec:
     ingressClassName: nginx-internal
     rules:
       - host: manni.test.she-test.com
         http:
           paths:
             - path: /
               pathType: Prefix
               backend:
                 service:
                   name: http        # kgateway proxy Service
                   port:
                     number: 443
   ```
   No `tls:` block — passthrough does not terminate. Backend is kgateway `http`
   Service on **443** (the Envoy HTTPS port).

3. **Bridge Ingress** — `.../ingress-to-kgateway.yaml`: `manni` was **removed**
   from both `tls.hosts` and the rules, so nginx no longer terminates it (that
   would conflict with passthrough).

4. **Gateway opt-in** — `.../gateway.yaml`:
   ```yaml
   spec:
     allowedListeners:
       namespaces:
         from: All
   ```
   Without this a Gateway rejects all ListenerSets by default.

### Customer repo — `k8s/overlay/staging/`

5. **Certificate** — `certificate.yaml`: `issuerRef` ClusterIssuer
   **`ca-selfsinged`**, `commonName`/`dnsNames: manni.test.she-test.com`,
   `secretName: app-staging-manni-tls`. Secret lands in `example-app-staging`,
   same namespace as the ListenerSet → no `ReferenceGrant` needed.

6. **ListenerSet** — `listenerset.yaml`:
   ```yaml
   apiVersion: gateway.networking.k8s.io/v1
   kind: ListenerSet
   metadata:
     name: example-app
   spec:
     parentRef:
       name: http
       namespace: kgateway-system
       kind: Gateway
       group: gateway.networking.k8s.io
     listeners:
       - name: manni-https
         protocol: HTTPS
         port: 443
         hostname: manni.test.she-test.com
         tls:
           mode: Terminate
           certificateRefs:
             - kind: Secret
               name: app-staging-manni-tls
         allowedRoutes:
           namespaces:
             from: Same
   ```

7. **HTTPRoute** — `http-route-manni.yaml`: `parentRefs` →
   `kind: ListenerSet`, `group: gateway.networking.k8s.io`, `name: example-app`,
   `sectionName: manni-https`; backend `my-nginx:80`.

8. **kustomization.yaml** — adds `certificate.yaml`, `listenerset.yaml`,
   `http-route-manni.yaml`. `namespace: example-app-staging` rewrites resource
   metadata only, not `parentRef.namespace`/secret refs.

The existing `http-route.yaml` (`test.she-test.com` on `http:80`) is unchanged.
`manni` is **HTTPS-only** (no `:80` path, since it was removed from the bridge).

## Certificate / issuer findings

- The `letsencrypt-production` ClusterIssuer referenced by the bridge Ingress
  **does not exist** in the cluster. That dangling reference — not "Let's Encrypt
  can't validate locally" — is why `kgateway-public-tls` was stuck `Ready=False`
  and nginx served its fake cert.
- The only working CA here is ClusterIssuer **`ca-selfsinged`**, whose CA
  certificate subject is **`CN=clickdocsdev.net`**. Hence every cert it signs
  shows `issuer=CN=clickdocsdev.net`. This is expected, not a bug.
- cert-manager's default cert duration is 90 days regardless of issuer, so a
  90-day validity does not imply Let's Encrypt.

## Verification (performed)

- nginx controller args include `--enable-ssl-passthrough=true`.
- `ListenerSet example-app`: `ACCEPTED=True`, `PROGRAMMED=True` (confirms the
  installed kgateway reconciles the `ListenerSet` v1 GVK).
- `Certificate app-staging-manni-cert`: `Ready=True`; secret
  `app-staging-manni-tls` present.
- `HTTPRoute my-nginx-manni`: attached.
- **Decisive test** — the served cert proves TLS terminates at the ListenerSet,
  not nginx:

  ```console
  $ echo | openssl s_client -connect manni.test.she-test.com:443 \
      -servername manni.test.she-test.com 2>/dev/null \
      | openssl x509 -noout -subject -issuer -ext subjectAltName
  subject=CN=manni.test.she-test.com
  issuer=CN=clickdocsdev.net
  X509v3 Subject Alternative Name:
      DNS:manni.test.she-test.com
  ```

  Single-host SAN = the app's own cert (the shared `kgateway-public-tls` cert has
  a 7-host SAN and empty subject). ✅

## Risks / caveats

- **hostPort rollout deadlock**: any change to the nginx-internal controller
  pod template re-triggers this if `updateStrategy` is ever reverted to
  RollingUpdate.
- **Shared-controller blast radius**: `enable-ssl-passthrough` and `Recreate`
  affect the whole `nginx-internal` controller (all internal hosts), not just
  `manni`.
- **Browser trust**: the app cert chains to the `clickdocsdev.net` CA; browsers
  warn unless that CA is imported into the OS/browser trust store. Correctness is
  unaffected.
- **Browser connection caching** can show the old cert after the cutover; use
  `openssl s_client` or a fresh private window to see ground truth.
