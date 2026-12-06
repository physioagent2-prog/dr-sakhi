import os
import sys
import psycopg2
from dotenv import load_dotenv

load_dotenv('.env')

host = os.getenv('AWS_RDS_ENDPOINT', 'physiodb-primary.crku2uwm8auw.ap-southeast-2.rds.amazonaws.com')
port = int(os.getenv('AWS_RDS_PORT', '5432'))
user = os.getenv('AWS_RDS_USER', 'postgres')
password = os.getenv('AWS_RDS_PASSWORD', 'Clinic2026Password123!')
dbname = os.getenv('AWS_RDS_DB_NAME', 'postgres')

print(f"Connecting to AWS RDS at {host}:{port}...")
try:
    conn = psycopg2.connect(
        host=host,
        port=port,
        dbname=dbname,
        user=user,
        password=password,
        sslmode='require',
        connect_timeout=15
    )
    print("SUCCESS: Connected to AWS RDS PostgreSQL!")
    cur = conn.cursor()
    with open('aws_rds_schema.sql', 'r') as f:
        sql = f.read()
    cur.execute(sql)
    conn.commit()
    print("SUCCESS: aws_rds_schema.sql executed and committed.")

    cur.execute("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public';")
    tables = [t[0] for t in cur.fetchall()]
    print("Tables verified on AWS RDS:", tables)
    cur.close()
    conn.close()
except Exception as e:
    print(f"Connection/execution error: {e}")
    sys.exit(1)
