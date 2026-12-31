-- Pictures of circuits can be WebP, and JPEG as before: Safari can't make WebP, and older apps send JPEG.
--
-- Apply it once, after the files before it, in the dashboard's SQL editor, and before the site and the app that send
-- WebP are out. See supabase/README.md.

update storage.buckets set allowed_mime_types = array['image/webp', 'image/jpeg'] where id = 'pictures';
