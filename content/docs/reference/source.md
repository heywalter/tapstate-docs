---
title: source
description: Define a reusable tapstate source connection, including its connector ID, endpoint settings, and source read mode.
sidebar:
  order: 2
ai:
  kind: reference
  id: source-resource
  aliases: [tapstate source reference, source connection yaml, target connection yaml]
---

`source` defines a reusable connector connection. A read connection includes
`mode`; a connection used only as a target omits it.

```yaml title="source/orders.tap.yml"
version: tapstate/v1
kind: source
id: orders
connector: mysql
mode: cdc
config:
  host: db.internal
  port: 3306
  database: production
  username: ${MYSQL_USER}
  password: ${MYSQL_PASSWORD}
tables:
  - users
  - /orders_.*/
  - audit_log
srs:
  enabled: true
  key: id
  queryable: false
  retention: 24h
  schema_evolution: track
metadata:
  description: Production order data
  labels:
    environment: production
experimental: {}
```

## Fields

### `id`

Unique in the workspace. A resource or inline ID cannot contain `.` because the
dot is reserved for stream addressing.

### `connector`

Connector ID from the catalog bundled with your tapstate version. Install or
register the matching connector artifact on the server before running a
pipeline.

### `mode`

Describes the connector's source-side read capability:

| Value | Connector read shape |
|---|---|
| `cdc` | Unbounded inserts, updates, and deletes |
| `snapshot` | Bounded one-shot read |
| `stream` | Unbounded message stream |
| `file` | Bounded file read |
| `api` | API or SaaS pull |

For a `cdc` source, the pipeline's `settings.read_mode` chooses whether a run
performs an initial snapshot, tails changes, or does both. Do not put
`start_from` under `source.options`.

### `config`

Connector-specific connection fields. Keep secrets out of committed files and
use the secret or environment-variable mechanism supported by your deployment.

The v1 Schema intentionally allows connector-owned keys. The current offline
validator can apply catalog rules to known keys, but unknown config keys can
still pass. Test network access, authentication, permissions, and representative
reads or writes against the real connector.

In the structured Source API, an omitted saved secret is
retained only if the connector is unchanged. Replace it with a supplied value,
or use `clearSecrets` to remove it; null is not a clearing operation. A
secret-redacted response is not a complete configuration backup. See
[Edit saved credentials](/docs/reference/rest-api#edit-saved-credentials).

### `tables`

For a connection used as a read source, an omitted `tables` field makes
tapstate select every table in its latest discovered schema. Run schema
discovery first; an omitted selector cannot start from an absent or empty
discovery result. Use explicit names or patterns when you need the selected set
to remain stable as the source schema changes.

A target-only connection does not read tables, so omit `tables` there.

Each item can be:

- a literal table or collection name;
- a `/regex/` selector;
- an object with `name` plus optional `filter`, `pk`, and reserved
  `options`.

Regex selectors also require a discovered schema. A literal can be used before
discovery, but once a discovered schema is available it must name one of its
tables.

The v1 grammar accepts `filter`, `pk`, and `options` on an object selector, but
the capture path supports an object with `name` only and returns `TS0360010`
when extra fields are present.

### `options`

Reserved engine-option map (`{}`). Place connector settings in `config` and
task-level read settings in `pipeline.settings`; any key inside `options` is
rejected with `TS0010002`.

### `srs`

SRS settings. They are valid only for a `cdc` source. Accepted fields are
`enabled`, `key`, `queryable`, `retention`, and `schema_evolution` (`ignore` or
`track`).

### `execution`

Controls the source node's batch and requested cluster-wide parallelism. The
current source reader runs with parallelism `1`; requesting more does not
partition the read. See [Node execution](/docs/reference/pipeline#node-execution)
for limits, defaults, and diagnostics.

See the [connector directory](/docs/connectors) for current roles, modes, and
external-system preparation.

## Connection and node settings

`source.config` stores connection settings (host, port, database, credentials,
and TLS options). Per-pipeline connector node parameters live on the pipeline's
`source[].nodeConfig` rather than in `source.config`; new and rebuilt captures
do not inherit general node parameters from the Source and fall back to the
connector's native defaults when omitted. See
[pipeline `source` references](/docs/reference/pipeline#source).

As an exception for before-image support, eligible CDC sources (such as MongoDB
6.0+ when collection pre-images are confirmed during connection checks) default
`preImage: true` on creation. When a connector declares a boolean `preImage`
node parameter and a pipeline omits `nodeConfig.preImage`, tapstate falls back
to the boolean `preImage` saved on the Source.

Check the [connector directory](/docs/connectors) and the registered connector's
live specification (`GET /api/connectors/{id}` or `tapstate connectors`) for
exact field names, defaults, and required values.
