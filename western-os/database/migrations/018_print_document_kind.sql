ALTER TABLE point_print_jobs ADD COLUMN document_kind TEXT NOT NULL DEFAULT 'comanda'
  CHECK (document_kind IN ('comanda','ticket'));
CREATE INDEX point_print_document_revision ON point_print_jobs(order_id,document_kind,revision);
