-- Read-only audit. Use a NEW independent Workbench connection to inspect committed data.
-- Do not Apply pending grid edits in the old connection.
-- Returns metadata/format flags only, never password or hash values.
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY, EXTRA
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = 'it_support_rag' AND TABLE_NAME = 'users'
ORDER BY ORDINAL_POSITION;

SELECT ENGINE FROM information_schema.TABLES
WHERE TABLE_SCHEMA = 'it_support_rag' AND TABLE_NAME = 'users';

SELECT email, role, status,
  CASE WHEN CHAR_LENGTH(password) = 60
    AND BINARY LEFT(password, 4) IN (BINARY '$2a$', BINARY '$2b$')
    AND password REGEXP '^[$]2[ab][$](0[4-9]|[12][0-9]|3[01])[$][./0-9A-Za-z]{53}$'
  THEN 'BCRYPT_FORMAT_SUPPORTED' ELSE 'NOT_SUPPORTED_BCRYPT_FORMAT' END AS password_format
FROM it_support_rag.users
WHERE email IN ('employee@test.local', 'it@test.local', 'admin@test.local')
ORDER BY email;

-- A format match does not prove which password matches the hash.
-- Missing rows must be reported; do not create accounts as part of this audit.
