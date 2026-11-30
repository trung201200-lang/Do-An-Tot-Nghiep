-- Stage 3. Run after 005 and 006; no deletion/backfill of old history or feedback.
ALTER TABLE ticket_feedback
  MODIFY type ENUM('CONFIRM','REWORK','ADMIN_REWORK') NOT NULL,
  DROP CHECK chk_ticket_feedback_reason,
  ADD CONSTRAINT chk_ticket_feedback_reason CHECK (
    (type='CONFIRM' AND reason IS NULL)
    OR (type IN ('REWORK','ADMIN_REWORK') AND reason IS NOT NULL AND CHAR_LENGTH(TRIM(reason)) BETWEEN 1 AND 4000)
  );

CREATE TABLE IF NOT EXISTS ticket_assignments (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ticket_id INT NOT NULL,
  actor_id INT NOT NULL,
  from_assignee_id INT NULL,
  to_assignee_id INT NOT NULL,
  history_id INT NOT NULL,
  request_key VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ticket_assignment_request (actor_id,request_key),
  UNIQUE KEY uq_ticket_assignment_history (history_id),
  KEY idx_ticket_assignment_ticket (ticket_id,id),
  FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  FOREIGN KEY (from_assignee_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  FOREIGN KEY (to_assignee_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  FOREIGN KEY (history_id) REFERENCES ticket_history(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ticket_notifications (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  recipient_id INT NOT NULL,
  ticket_id INT NOT NULL,
  feedback_id INT NULL,
  assignment_id INT NULL,
  type ENUM('EMPLOYEE_REWORK','ADMIN_REWORK','ASSIGNMENT') NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at TIMESTAMP NULL DEFAULT NULL,
  UNIQUE KEY uq_notification_feedback_recipient (feedback_id,recipient_id),
  UNIQUE KEY uq_notification_assignment_recipient (assignment_id,recipient_id),
  KEY idx_notification_recipient (recipient_id,id),
  FOREIGN KEY (recipient_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  FOREIGN KEY (feedback_id) REFERENCES ticket_feedback(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  FOREIGN KEY (assignment_id) REFERENCES ticket_assignments(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_notification_source CHECK (
    (type='ASSIGNMENT' AND assignment_id IS NOT NULL AND feedback_id IS NULL)
    OR (type IN ('EMPLOYEE_REWORK','ADMIN_REWORK') AND feedback_id IS NOT NULL AND assignment_id IS NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
