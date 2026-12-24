FROM grafana/tempo:2.6.1
USER root
COPY infra/observability/tempo/tempo.yml /etc/tempo/tempo.yml
RUN chmod 644 /etc/tempo/tempo.yml
USER 10001
