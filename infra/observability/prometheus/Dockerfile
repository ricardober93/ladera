FROM prom/prometheus:v2.55.1
USER root
COPY infra/observability/prometheus/prometheus.yml /etc/prometheus/prometheus.yml
RUN chmod 644 /etc/prometheus/prometheus.yml
USER 65534
