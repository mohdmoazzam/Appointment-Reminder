-- The product is now called BookWise: update the seeded default email templates.
UPDATE "email_templates"
SET "html" = REPLACE("html", 'ShowUp', 'BookWise'),
    "text" = REPLACE("text", 'ShowUp', 'BookWise'),
    "subject" = REPLACE("subject", 'ShowUp', 'BookWise'),
    "updated_at" = CURRENT_TIMESTAMP
WHERE "is_default" = true;
