{{- define "emberline.fullname" -}}
{{- if contains "emberline" .Release.Name -}}
{{- .Release.Name | trunc 50 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-emberline" .Release.Name | trunc 50 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{/* The labels that never change: a pod template with the chart's version in it would restart the agents on every upgrade. */}}
{{- define "emberline.selector" -}}
app.kubernetes.io/name: emberline
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "emberline.labels" -}}
{{ include "emberline.selector" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{- end -}}

{{/* (list $ "core") -> image reference; ops uses the runner's. */}}
{{- define "emberline.image" -}}
{{- $root := index . 0 -}}
{{- $image := (index $root.Values (index . 1)).image -}}
{{- printf "%s:%s" $image.repository ($image.tag | default $root.Chart.AppVersion) -}}
{{- end -}}

{{/* (list $ "data") -> name of the claim. */}}
{{- define "emberline.claim" -}}
{{- $root := index . 0 -}}
{{- $name := index . 1 -}}
{{- (index $root.Values.persistence $name).existingClaim | default (printf "%s-%s" (include "emberline.fullname" $root) $name) -}}
{{- end -}}

{{- define "emberline.volume" -}}
- name: {{ index . 1 }}
  persistentVolumeClaim:
    claimName: {{ include "emberline.claim" . }}
{{- end -}}

{{- define "emberline.runnerPorts" -}}
{{- .Values.previews.runnerPorts | default (eq .Values.previews.type "NodePort" | ternary "30300-30324" "4300-4324") -}}
{{- end -}}

{{- define "emberline.dockerPorts" -}}
{{- .Values.previews.dockerPorts | default (eq .Values.previews.type "NodePort" | ternary "30325-30349" "4325-4349") -}}
{{- end -}}

{{- define "emberline.allowedHosts" -}}
{{- $hosts := .Values.allowedHosts -}}
{{- if .Values.ingress.enabled -}}{{- $hosts = append $hosts (required "ingress.host: the host name you open Emberline by" .Values.ingress.host) -}}{{- end -}}
{{- if .Values.httpRoute.enabled -}}{{- $hosts = concat $hosts .Values.httpRoute.hostnames -}}{{- end -}}
{{- $hosts | uniq | join "," -}}
{{- end -}}

{{/* Empty: the private networks that pods have their addresses from, when a proxy is set up here. */}}
{{- define "emberline.trustProxy" -}}
{{- if eq (toString .Values.trustProxy) "true" -}}{{- fail "trustProxy: true is no longer possible. Leave it empty, or list your proxies' addresses and ranges" -}}
{{- else if not (kindIs "invalid" .Values.trustProxy) -}}{{- .Values.trustProxy -}}
{{- else if or .Values.ingress.enabled .Values.httpRoute.enabled -}}10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10,fc00::/7
{{- else -}}false{{- end -}}
{{- end -}}

{{/* (list $ "core") -> what every part's Deployment starts with, up to the pod's own fields. */}}
{{- define "emberline.deployment" -}}
{{- $root := index . 0 -}}
{{- $part := index . 1 -}}
apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{ include "emberline.fullname" $root }}-{{ $part }}
  labels:
    {{- include "emberline.labels" $root | nindent 4 }}
    app.kubernetes.io/component: {{ $part }}
spec:
  replicas: 1
  revisionHistoryLimit: 3
  # Never two of a part at once: they share the database, sockets and volumes.
  strategy:
    type: Recreate
  selector:
    matchLabels:
      {{- include "emberline.selector" $root | nindent 6 }}
      app.kubernetes.io/component: {{ $part }}
{{- end -}}

{{- define "emberline.podMetadata" -}}
{{- $root := index . 0 -}}
labels:
  {{- with $root.Values.podLabels }}
  {{- toYaml . | nindent 2 }}
  {{- end }}
  {{- include "emberline.selector" $root | nindent 2 }}
  app.kubernetes.io/component: {{ index . 1 }}
{{- with $root.Values.podAnnotations }}
annotations:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- end -}}

{{/* No service account token: agents must not reach the cluster's API. No service links: a service named
emberline would set EMBERLINE_PORT, which core reads as its own. */}}
{{- define "emberline.podSpec" -}}
automountServiceAccountToken: false
enableServiceLinks: false
{{- with .Values.imagePullSecrets }}
imagePullSecrets:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.priorityClassName }}
priorityClassName: {{ . }}
{{- end }}
{{- with .Values.nodeSelector }}
nodeSelector:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.tolerations }}
tolerations:
  {{- toYaml . | nindent 2 }}
{{- end }}
# All parts on one node: they share the volumes, and the sockets in them.
affinity:
  podAffinity:
    requiredDuringSchedulingIgnoredDuringExecution:
      - topologyKey: kubernetes.io/hostname
        labelSelector:
          matchLabels:
            {{- include "emberline.selector" . | nindent 12 }}
          matchExpressions:
            - { key: app.kubernetes.io/component, operator: In, values: [core, runner, ops, docker] }
{{- end -}}

{{/* Kubernetes makes a volume's folders as root's. This hands the mounted ones to their users,
and only to them; never what is in them. */}}
{{- define "emberline.prepareSecurity" -}}
runAsUser: 0
runAsNonRoot: false
allowPrivilegeEscalation: false
capabilities:
  drop: [ALL]
  add: [CHOWN, DAC_OVERRIDE, FOWNER]
{{- end -}}
