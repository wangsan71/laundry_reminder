# Caddy with the Aliyun DNS solver, for DNS-01 issuance on non-standard
# ports (mainland home ISPs commonly block 80/443 inbound).
FROM caddy:2-builder AS builder
RUN xcaddy build --with github.com/caddy-dns/aliyun

FROM caddy:2-alpine
COPY --from=builder /usr/bin/caddy /usr/bin/caddy
