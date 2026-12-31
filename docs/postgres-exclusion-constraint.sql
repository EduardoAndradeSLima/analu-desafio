-- Equivalente PostgreSQL para garantia atomica de nao-sobreposicao de horarios.
-- No ambiente local/serverless deste projeto usamos SQLite (WAL + BEGIN IMMEDIATE)
-- com a tabela appointment_slot_locks em buckets de 5 minutos:
--   PRIMARY KEY (professional_id, bucket_epoch_min)
-- Em PostgreSQL de producao, a mesma invariante e aplicada diretamente pelo indice GiST:

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS appointments (
  id                text PRIMARY KEY,
  code              text NOT NULL UNIQUE,
  clinic_id         text NOT NULL,
  professional_id   text NOT NULL,
  service_id        text NOT NULL,
  patient_id        text NOT NULL,
  patient_name      text NOT NULL,
  beneficiary_name  text,
  starts_at         timestamptz NOT NULL,
  ends_at           timestamptz NOT NULL,
  status            text NOT NULL CHECK (
    status IN (
      'awaiting_confirmation',
      'confirmed',
      'cancelled',
      'completed',
      'no_show'
    )
  ),
  notes             text,
  is_override       boolean NOT NULL DEFAULT false,
  override_reason   text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);

-- Impede duas consultas ativas sobrepostas para o mesmo profissional,
-- inclusive sobreposicoes parciais (ex.: 15 min vs 60 min).
-- Consultas canceladas ou nao-comparecidas liberam o intervalo automaticamente.
-- Encaixes explicitos (is_override = true) exigem registro em override_audit_logs.
ALTER TABLE appointments
  ADD CONSTRAINT appointments_no_overlap
  EXCLUDE USING gist (
    professional_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  )
  WHERE (status IN ('awaiting_confirmation', 'confirmed') AND is_override = false);

CREATE TABLE IF NOT EXISTS override_audit_logs (
  id              text PRIMARY KEY,
  appointment_id  text NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  actor           text NOT NULL,
  reason          text NOT NULL,
  violations_json jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
