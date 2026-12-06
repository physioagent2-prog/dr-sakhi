import psycopg2

# Supabase direct host uses IPv6 which many ISPs timeout on.
# Testing Supabase Connection Pooler (supports IPv4)
pooler_url = "postgresql://postgres.rvwiwtooetgrtxyztdgs:01061999%40Dikshant@aws-0-ap-south-1.pooler.supabase.com:6543/postgres"

# Also try session mode
pooler_session = "postgresql://postgres.rvwiwtooetgrtxyztdgs:01061999%40Dikshant@aws-0-ap-south-1.pooler.supabase.com:5432/postgres"

def try_conn(url, desc):
    try:
        print(f"Testing {desc}...")
        conn = psycopg2.connect(url, connect_timeout=8)
        cur = conn.cursor()
        cur.execute("SELECT version();")
        v = cur.fetchone()
        print(f"SUCCESS {desc}:", v[0])
        conn.close()
        return True
    except Exception as e:
        print(f"FAILED {desc}:", e)
        return False

try_conn(pooler_url, "Transaction Pooler (6543)")
try_conn(pooler_session, "Session Pooler (5432)")
