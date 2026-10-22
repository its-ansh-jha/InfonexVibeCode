# DigitalOcean Project Databases

InfonexAgent can provision persistent PostgreSQL credentials for user projects through DigitalOcean Managed Databases.

## Required Configuration

Set these environment variables on the InfonexAgent server:

```env
DIGITALOCEAN_API_TOKEN=dop_v1_your_token
DIGITALOCEAN_DATABASE_CLUSTER_ID=your_managed_postgres_cluster_id
```

With this setup, `create_postgresql_database_tool` creates a separate database and database user on the configured cluster, then writes the project connection settings into that project's `.env`.

## Optional Cluster Creation

By default, InfonexAgent reuses one configured cluster. This is recommended because creating a new DigitalOcean database cluster is slow and creates additional cost.

To allow automatic cluster creation when `DIGITALOCEAN_DATABASE_CLUSTER_ID` is missing:

```env
DIGITALOCEAN_AUTO_CREATE_CLUSTER=true
DIGITALOCEAN_DATABASE_REGION=nyc3
DIGITALOCEAN_DATABASE_SIZE=db-s-1vcpu-1gb
DIGITALOCEAN_DATABASE_VERSION=14
DIGITALOCEAN_DATABASE_NODES=1
```

## Fallback Behavior

If DigitalOcean is not configured, the tool falls back to a temporary sandbox Postgres database. Disable that fallback with:

```env
DIGITALOCEAN_DATABASE_FALLBACK_TO_SANDBOX=false
```

Sandbox databases are not durable. DigitalOcean databases are persistent and survive sandbox expiration.
