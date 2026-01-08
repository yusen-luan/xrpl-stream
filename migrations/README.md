# Database Migrations

This directory contains SQL migration scripts for the Supabase PostgreSQL database.

## Setup Instructions

### 1. Create a Supabase Project

1. Go to [supabase.com](https://supabase.com)
2. Create a new project
3. Wait for the database to be provisioned

### 2. Get Your Credentials

From your Supabase project dashboard:
- Go to **Settings** → **API**
- Copy your **Project URL** (e.g., `https://xxxxx.supabase.co`)
- Copy your **anon/public key** 
- Copy your **service_role key** (for server-side operations)

### 3. Configure Environment Variables

Create a `.env` file in the root directory with:

```env

# XRPL Configuration (existing)
XRPL_NETWORK=testnet
PORT=3000
```

### 4. Run the Migration

#### Option A: Using Supabase SQL Editor (Recommended)

1. Go to your Supabase project dashboard
2. Navigate to **SQL Editor**
3. Click **New Query**
4. Copy and paste the contents of `001_initial_schema.sql`
5. Click **Run** to execute the migration

#### Option B: Using Supabase CLI

```bash
# Install Supabase CLI (if not installed)
npm install -g supabase

# Login to Supabase
supabase login

# Link to your project
supabase link --project-ref your-project-ref

# Run migrations
supabase db push
```

## Schema Overview

### `channels` Table

Stores the state of each payment channel:

| Column | Type | Description |
|--------|------|-------------|
| `channel_id` | TEXT (PK) | XRPL payment channel ID |
| `last_valid_amount` | TEXT | Highest validated off-chain amount (drops) |
| `last_finalized_amount` | TEXT | Last on-chain claimed amount (drops) |
| `created_at` | TIMESTAMPTZ | When channel was created |
| `last_modified` | TIMESTAMPTZ | Last update timestamp |
| `last_update_time` | BIGINT | Unix timestamp of last update |
| `last_finalization_time` | BIGINT | Unix timestamp of last finalization |
| `metadata` | JSONB | Additional channel metadata |

### `claim_history` Table

Stores historical claims for each channel:

| Column | Type | Description |
|--------|------|-------------|
| `id` | BIGSERIAL (PK) | Auto-incrementing ID |
| `channel_id` | TEXT (FK) | Reference to channels table |
| `amount` | TEXT | Claimed amount in drops |
| `signature` | TEXT | Cryptographic signature |
| `public_key` | TEXT | Sender's public key |
| `signer` | TEXT | XRPL address of signer |
| `timestamp` | BIGINT | Unix timestamp (ms) |
| `created_at` | TIMESTAMPTZ | Database insert time |

## Verification

After running the migration, verify the tables exist:

```sql
SELECT table_name 
FROM information_schema.tables 
WHERE table_schema = 'public' 
AND table_name IN ('channels', 'claim_history');
```

## Security Notes

- The `service_role` key bypasses Row Level Security (RLS)
- For production, enable RLS and create appropriate policies (commented out in migration)
- Never commit your `.env` file or expose your service role key
- Use the `anon` key for client-side applications
- Use the `service_role` key only on the server side

## Troubleshooting

### "relation already exists" error
The migration uses `IF NOT EXISTS` clauses, so it's safe to run multiple times. This error can be ignored.

### Connection errors
- Verify your `SUPABASE_URL` and keys are correct
- Check that your Supabase project is active
- Ensure your IP is not blocked (Supabase allows all IPs by default)

### Performance issues
- The migration includes indexes for common queries
- For high-volume applications, consider partitioning the `claim_history` table
- Monitor query performance in Supabase dashboard

## Future Migrations

Add new migrations as `002_description.sql`, `003_description.sql`, etc.

Keep migrations:
- **Idempotent**: Can be run multiple times safely
- **Forward-only**: Never modify existing migrations
- **Well-documented**: Include comments explaining changes
