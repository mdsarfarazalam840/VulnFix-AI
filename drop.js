import { Pool } from '@neondatabase/serverless';
import 'dotenv/config';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;').then(() => {
  console.log('done');
  process.exit(0);
}).catch(console.error);
