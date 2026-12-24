FROM grafana/loki:3.2.1
USER root
COPY infra/observability/loki/loki.yml /etc/loki/loki.yml
RUN chmod 644 /etc/loki/loki.yml
USER 10001
