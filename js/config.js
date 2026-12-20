// New Bharat Roadways — Supabase connection
// Supabase → Project Settings → API se dono values copy karke yahan paste karein.
// "anon public" key browser ke liye safe hai (security database ki RLS rules se hoti hai).
// service_role key yahan KABHI mat daalna.
window.NBR_CONFIG = {
  SUPABASE_URL: "https://ylzjweppaevxfrccfxvv.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inlsemp3ZXBwYWV2eGZyY2NmeHZ2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc3MTM5NzIsImV4cCI6MjExMzI4OTk3Mn0.5WovGvYI44HaBUJmx-p2tYHszeAykm323hclywvYNrA",
  STAFF_EMAIL_DOMAIN: "staff.lifelineapp.in" // staff phone number se login ID banta hai: 9876543210@staff.lifelineapp.in
};
