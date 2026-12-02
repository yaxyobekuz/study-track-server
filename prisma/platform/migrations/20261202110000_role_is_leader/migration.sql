-- RAHBAR ROLI BELGISI — «Rahbarlar» chat guruhi va to'lov kuzatuvi uchun.
-- Mavjud rollarda belgi O'CHIQ: qaysi rol rahbar ekanini
-- `npm run roles:mark-leaders` ro'yxat bilan ko'rsatadi, `--apply` yoqadi.
ALTER TABLE "roles" ADD COLUMN "is_leader" BOOLEAN NOT NULL DEFAULT false;
