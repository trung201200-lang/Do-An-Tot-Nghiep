-- Additive stage 2 migration. Requires 005. No changes to old Ticket/history rows.
CREATE TABLE IF NOT EXISTS ticket_feedback (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ticket_id INT NOT NULL,
  solution_id INT NOT NULL,
  actor_id INT NOT NULL,
  history_id INT NOT NULL,
  type ENUM('CONFIRM', 'REWORK') NOT NULL,
  reason TEXT NULL,
  request_key VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ticket_feedback_solution (solution_id),
  UNIQUE KEY uq_ticket_feedback_request (actor_id, request_key),
  UNIQUE KEY uq_ticket_feedback_history (history_id),
  KEY idx_ticket_feedback_ticket (ticket_id, id),
  CONSTRAINT fk_ticket_feedback_ticket FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ticket_feedback_solution FOREIGN KEY (solution_id) REFERENCES ticket_solutions(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ticket_feedback_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_ticket_feedback_history FOREIGN KEY (history_id) REFERENCES ticket_history(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_ticket_feedback_reason CHECK (
    (type = 'CONFIRM' AND reason IS NULL)
    OR (type = 'REWORK' AND reason IS NOT NULL AND CHAR_LENGTH(TRIM(reason)) BETWEEN 1 AND 4000)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
