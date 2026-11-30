-- Stage 1: additive migration. No USE statement and no change to existing rows.
-- Run through the guarded tool on a separately restored test database first.
CREATE TABLE IF NOT EXISTS ticket_solutions (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ticket_id INT NOT NULL,
  version INT UNSIGNED NOT NULL,
  content TEXT NOT NULL,
  author_id INT NULL,
  authored_at TIMESTAMP NULL DEFAULT NULL,
  recorded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  source ENUM('LEGACY_SNAPSHOT', 'IT_SUBMISSION') NOT NULL,
  UNIQUE KEY uq_ticket_solutions_version (ticket_id, version),
  CONSTRAINT fk_ticket_solutions_ticket FOREIGN KEY (ticket_id)
    REFERENCES tickets (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ticket_solutions_author FOREIGN KEY (author_id)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_ticket_solutions_provenance CHECK (
    (source = 'LEGACY_SNAPSHOT' AND version = 0 AND author_id IS NULL AND authored_at IS NULL)
    OR (source = 'IT_SUBMISSION' AND version > 0 AND author_id IS NOT NULL AND authored_at IS NOT NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Preserve the exact remaining text, including whitespace; do not infer its author.
-- Existing versions mean this Ticket has already been captured/processed.
INSERT INTO ticket_solutions (ticket_id, version, content, author_id, authored_at, source)
SELECT t.id, 0, t.solution, NULL, NULL, 'LEGACY_SNAPSHOT'
FROM tickets t
WHERE t.solution IS NOT NULL AND OCTET_LENGTH(t.solution) > 0
  AND NOT EXISTS (SELECT 1 FROM ticket_solutions s WHERE s.ticket_id = t.id);
