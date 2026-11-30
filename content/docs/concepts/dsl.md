---
title: Resources and pipelines
description: Understand the tapstate resource model and how reusable declarations compose into a pipeline
ai:
  kind: concept
  id: resources-and-pipelines
  aliases: [tapstate dsl, tapstate resources, tapstate pipeline, tapstate yaml]
---

Tapstate describes connections, transforms, and pipeline outputs as declarative
resources using `version: tapstate/v1`. You can
[build pipelines visually in the web application](/docs/guides/build-a-pipeline)
and inspect the generated definition at any time via **Inspect Plan** (**DSL
Preview**), or author `*.tap.yml` files directly in a Git-tracked workspace.

For file-based authoring, start with
[Create your own workspace](/docs/overview/create-workspace). For exact field
shapes, use the [resource grammar](/docs/reference/dsl-grammar).

## Draft, published configuration, and run

A **draft** is saved authoring work. It can be incomplete and does not run.
Compiling a draft checks whether it can produce a valid pipeline definition.
**Result Preview** goes further: it reads a bounded source sample and shows the
transformed result without writing to the destination.

**Publishing** a draft stores its runnable configuration as an artifact:

- **In the web application:** Selecting **Start pipeline** saves the draft,
  checks and publishes its configuration, and requests a run.
- **Through the CLI (self-hosted):** Running `apply` stores `*.tap.yml`
  artifacts directly without starting a pipeline or replacing an active run.

A **run** executes a published pipeline revision. If you publish changes while a
pipeline is running, stop and start deliberately to use the new revision,
choosing whether to keep or clear state first. See
[Manage pipelines](/docs/guides/manage-pipelines) (or
[Apply and run a pipeline](/docs/guides/apply-and-run) for the CLI).

## Five resource kinds

- `source` owns connector configuration. A read source has `mode`; a target
  connection omits it.
- `transform` holds reusable, input-independent logic.
- `view` holds reusable materialization settings for tapstate's managed state store.
- `serve` holds reusable external sync, query, and push declarations.
- `pipeline` wires sources and transforms to a view, a serve surface, or both.

```text
source ──→ pipeline ──→ view ──→ managed state store
              │
              ├── transform (inline or reusable)
              └── serve.sync ──→ external target connection
```

## Example relationship

```yaml title="pipeline/active-users.tap.yml" structure-only
version: tapstate/v1
kind: pipeline
id: active-users
source: mysql-prod
settings:
  read_mode: snapshot_and_cdc
transforms:
  - id: filter-active
    from: [users]
    type: filter
    expr: "after.status == 'active'"
view:
  id: profile-state
  from: filter-active
  primary_key: id
```

`mysql-prod` is the read source in this example. The view consumes the
`filter-active` transform; if you add `serve.sync`, its `source` names the
external target connection that receives the same pipeline result.

Declaring `view` is the complete instruction to materialize the current
pipeline result; no `serve` block is required. Add `serve.sync` when the same
result must also be delivered to a system outside tapstate. If both are
declared, the view and the external serve output are independent consumers of
the pipeline result.

## Why use a declarative model

Whether you edit pipelines visually in the web application or commit `.tap.yml`
files to Git, the shared resource contract gives you:

- Stable IDs and explicit references across connections, transforms, and views
- Reviewable diffs for human reviews and AI-assisted edits
- Secret separation instead of credentials stored in plain text
- Schema validation and deterministic diagnostics before deployment
- One resource model shared by the web builder, CLI, REST API, and MCP

## What validation proves

Offline validation checks resource syntax, cross-references, and known catalog
rules. It does not open network connections, install connector JARs, or verify
that every schema-declared feature is active on your server.

After validation, test connectivity and sample data in a non-production
environment. See the [resource grammar](/docs/reference/dsl-grammar) for the
full validation boundary.
