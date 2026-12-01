-- Run once if app_users was created from an earlier RutinasGym schema.
ALTER TABLE app_users ADD (username_norm VARCHAR2(80 CHAR));
ALTER TABLE app_users ADD CONSTRAINT app_users_username_uq UNIQUE (username_norm);
