FROM grafana/grafana:11.4.0
USER root
COPY infra/observability/grafana/provisioning /etc/grafana/provisioning
COPY infra/observability/grafana/dashboards /etc/grafana/dashboards
RUN chmod -R a+rX /etc/grafana/provisioning /etc/grafana/dashboards
USER grafana
