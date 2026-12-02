-- TAYYOR AVATAR — mbsi_school emoji katalogi kodlari ("math-03").
-- Kod 8 belgiga sig'maydi (`<fan guruhi>-<01..10>`), shuning uchun 16.
-- Eski `a01…a24` qiymatlari o'zgarmaydi.
ALTER TABLE "user_directory" ALTER COLUMN "avatar_preset" TYPE VARCHAR(16);
