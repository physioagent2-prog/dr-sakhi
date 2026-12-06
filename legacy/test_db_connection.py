import psycopg2
import urllib.parse

# Encoded '@' in password as %40
db_url = "postgresql://postgres:01061999%40Dikshant@db.rvwiwtooetgrtxyztdgs.supabase.co:5432/postgres"

try:
    conn = psycopg2.connect(db_url, connect_timeout=15)
    cur = conn.cursor()
    cur.execute("SELECT version();")
    ver = cur.fetchone()
    print("SUCCESS: Connected to PostgreSQL!")
    print("Version:", ver[0])
    
    cur.execute("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public';")
    tables = cur.fetchall()
    print("Tables in public schema:", [t[0] for t in tables])
    conn.close()
except Exception as e:
    print("ERROR:", e)
