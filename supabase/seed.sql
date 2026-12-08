-- =============================================================================
-- SMS 2.0 Synthetic Seed Data (LOCAL / STAGING / DISPOSABLE DEMO ONLY)
-- =============================================================================
-- NEVER run against a live school production database.
-- Creates School A (primary SDICUSASA local instance) and School B (cross-tenant test fixture).
-- Covers: archived/active/draft sessions, sections, multi-child guardian, promotion history,
-- published & draft exams, prior-year dues, cash receipt, verified UPI payment,
-- published & draft notices/events/gallery, timetable slots, and homework.
-- Local synthetic demo credential for all seeded accounts: SmsLocalTest@2026!
-- =============================================================================

BEGIN;

DO $$
DECLARE
  v_school_a uuid := '11111111-1111-1111-1111-111111111111';
  v_school_b uuid := '22222222-2222-2222-2222-222222222222';

  -- Profiles / Auth users (School A)
  v_u_admin_a   uuid := 'aaaaaaaa-0001-0001-0001-000000000001';
  v_u_acc_a     uuid := 'aaaaaaaa-0001-0001-0001-000000000002';
  v_u_exam_a    uuid := 'aaaaaaaa-0001-0001-0001-000000000003';
  v_u_adm_off_a uuid := 'aaaaaaaa-0001-0001-0001-000000000004';
  v_u_teach_1   uuid := 'aaaaaaaa-0001-0001-0001-000000000005';
  v_u_teach_2   uuid := 'aaaaaaaa-0001-0001-0001-000000000006';
  v_u_stu_1     uuid := 'aaaaaaaa-0001-0001-0001-000000000007';
  v_u_stu_2     uuid := 'aaaaaaaa-0001-0001-0001-000000000008';
  v_u_stu_3     uuid := 'aaaaaaaa-0001-0001-0001-000000000009';
  v_u_guard_1   uuid := 'aaaaaaaa-0001-0001-0001-000000000010';
  v_u_disabled  uuid := 'aaaaaaaa-0001-0001-0001-000000000011';

  -- School B fixture actors (Tenant isolation testing)
  v_u_admin_b   uuid := 'bbbbbbbb-0002-0002-0002-000000000001';
  v_u_stu_b     uuid := 'bbbbbbbb-0002-0002-0002-000000000002';

  -- Sessions (School A & B)
  v_sess_prev   uuid := 'c0000001-0000-0000-0000-000000000001';
  v_sess_curr   uuid := 'c0000001-0000-0000-0000-000000000002';
  v_sess_next   uuid := 'c0000001-0000-0000-0000-000000000003';
  v_sess_b      uuid := 'c0000002-0000-0000-0000-000000000001';

  -- Classes
  v_cls_nurs uuid := 'd0000001-0000-0000-0000-000000000001';
  v_cls_6    uuid := 'd0000001-0000-0000-0000-000000000006';
  v_cls_7    uuid := 'd0000001-0000-0000-0000-000000000007';
  v_cls_10   uuid := 'd0000001-0000-0000-0000-000000000010';
  v_cls_12   uuid := 'd0000001-0000-0000-0000-000000000012';
  v_cls_b6   uuid := 'd0000002-0000-0000-0000-000000000006';

  v_stream_gen uuid := 'e0000001-0000-0000-0000-000000000001';
  v_stream_sci uuid := 'e0000001-0000-0000-0000-000000000002';

  -- Class offerings & sections
  v_off_6_prev uuid := 'f0000001-0000-0000-0000-000000000001';
  v_off_6_curr uuid := 'f0000001-0000-0000-0000-000000000002';
  v_off_7_curr uuid := 'f0000001-0000-0000-0000-000000000003';
  v_off_10_curr uuid := 'f0000001-0000-0000-0000-000000000004';
  v_off_12_curr uuid := 'f0000001-0000-0000-0000-000000000005';
  v_off_7_next uuid := 'f0000001-0000-0000-0000-000000000006';
  v_off_b6     uuid := 'f0000002-0000-0000-0000-000000000001';

  v_sec_6a_prev uuid := 'f1000001-0000-0000-0000-000000000001';
  v_sec_6a_curr uuid := 'f1000001-0000-0000-0000-000000000002';
  v_sec_7a_curr uuid := 'f1000001-0000-0000-0000-000000000003';
  v_sec_7b_curr uuid := 'f1000001-0000-0000-0000-000000000004';
  v_sec_12a_curr uuid := 'f1000001-0000-0000-0000-000000000005';
  v_sec_7a_next uuid := 'f1000001-0000-0000-0000-000000000006';
  v_sec_b6a     uuid := 'f1000002-0000-0000-0000-000000000001';

  -- Subjects
  v_sub_math uuid := 'a1000001-0000-0000-0000-000000000001';
  v_sub_sci  uuid := 'a1000001-0000-0000-0000-000000000002';
  v_sub_eng  uuid := 'a1000001-0000-0000-0000-000000000003';

  -- People Entities
  v_teacher_1 uuid := 'b1000001-0000-0000-0000-000000000001';
  v_teacher_2 uuid := 'b1000001-0000-0000-0000-000000000002';
  v_student_1 uuid := 'b2000001-0000-0000-0000-000000000001';
  v_student_2 uuid := 'b2000001-0000-0000-0000-000000000002';
  v_student_3 uuid := 'b2000001-0000-0000-0000-000000000003';
  v_student_b uuid := 'b2000002-0000-0000-0000-000000000001';
  v_guard_1   uuid := 'b3000001-0000-0000-0000-000000000001';

  -- Enrollments
  v_enr_s1_prev uuid := 'b4000001-0000-0000-0000-000000000001';
  v_enr_s1_curr uuid := 'b4000001-0000-0000-0000-000000000002';
  v_enr_s2_curr uuid := 'b4000001-0000-0000-0000-000000000003';
  v_enr_s3_curr uuid := 'b4000001-0000-0000-0000-000000000004';
  v_enr_sb_curr uuid := 'b4000002-0000-0000-0000-000000000001';

  -- Exams & Subjects
  v_exam_pub   uuid := 'e1000001-0000-0000-0000-000000000001';
  v_exam_draft uuid := 'e1000001-0000-0000-0000-000000000002';
  v_exsub_math_pub uuid := 'e2000001-0000-0000-0000-000000000001';
  v_exsub_sci_draft uuid := 'e2000001-0000-0000-0000-000000000002';

  -- Fees & Payments
  v_cat_tuition uuid := 'f2000001-0000-0000-0000-000000000001';
  v_cat_exam    uuid := 'f2000001-0000-0000-0000-000000000002';
  v_fs_7_tuit   uuid := 'f3000001-0000-0000-0000-000000000001';
  v_fs_7_exam   uuid := 'f3000001-0000-0000-0000-000000000002';
  v_sf_old_due  uuid := 'f4000001-0000-0000-0000-000000000001';
  v_sf_apr_tuit uuid := 'f4000001-0000-0000-0000-000000000002';
  v_sf_may_tuit uuid := 'f4000001-0000-0000-0000-000000000003';
  v_sf_exam_fee uuid := 'f4000001-0000-0000-0000-000000000004';
  v_pay_cash    uuid := 'f5000001-0000-0000-0000-000000000001';

  -- Periods & Gallery
  v_period_1 uuid := 'p1000001-0000-0000-0000-000000000001';
  v_album_1  uuid := 'a2000001-0000-0000-0000-000000000001';
  v_pw_hash  text := crypt('SmsLocalTest@2026!', gen_salt('bf', 10));
BEGIN
  -- 1. Schools & Settings
  INSERT INTO public.schools (id, code, name, short_name, tagline, board_affiliation)
  VALUES
    (v_school_a, 'SDICUSASA', 'SDICUSASA Senior Secondary School', 'SDICUSASA', 'Nurturing Excellence & Integrity Since 1995', 'Uttar Pradesh Board'),
    (v_school_b, 'VIDYATEST', 'Vidya Bharti Demo School B', 'VBSB', 'Multi-Tenant Isolation Test Fixture School', 'CBSE')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.school_settings (school_id, settings_json, curriculum_json, website_content_json, admission_open)
  VALUES (
    v_school_a,
    jsonb_build_object(
      'schoolName', 'SDICUSASA Senior Secondary School',
      'shortName', 'SDICUSASA',
      'affiliation', 'Uttar Pradesh Board (U.P. Board)',
      'email', 'admissions@sdicusasa.edu.in',
      'phone', '+91-9876543210',
      'address', 'Shikohabad Road, Firozabad, Uttar Pradesh',
      'principalName', 'Dr. R. K. Sharma'
    ),
    jsonb_build_array(
      jsonb_build_object('stage', 'Primary', 'grades', 'Nursery – Class 5', 'subjects', jsonb_build_array('English', 'Hindi', 'Mathematics', 'Environmental Studies', 'Art & Computer Basics')),
      jsonb_build_object('stage', 'Middle & High School', 'grades', 'Class 6 – Class 10', 'subjects', jsonb_build_array('English', 'Hindi', 'Mathematics', 'Science', 'Social Science', 'Computer Applications')),
      jsonb_build_object('stage', 'Senior Secondary', 'grades', 'Class 11 – Class 12', 'subjects', jsonb_build_array('Physics', 'Chemistry', 'Mathematics', 'Biology', 'Accountancy', 'Business Studies', 'Computer Science'))
    ),
    jsonb_build_object('admissionsBannerText', 'Admissions Open for Academic Session 2026–27'),
    true
  ),
  (
    v_school_b,
    jsonb_build_object('schoolName', 'Vidya Bharti Demo School B', 'shortName', 'VBSB'),
    '[]'::jsonb,
    '{}'::jsonb,
    false
  )
  ON CONFLICT (school_id) DO NOTHING;

  -- 2. Auth Users & Profiles (School A + B)
  INSERT INTO auth.users (id, email, encrypted_password, raw_app_meta_data, raw_user_meta_data)
  VALUES
    (v_u_admin_a,   'admin.a@sdicusasa.test',   v_pw_hash, '{"school_code":"SDICUSASA","role":"owner"}'::jsonb,   '{"full_name":"Principal Admin"}'::jsonb),
    (v_u_acc_a,     'accounts.a@sdicusasa.test',v_pw_hash, '{"school_code":"SDICUSASA","role":"accountant"}'::jsonb,'{"full_name":"Ramesh Verma (Accountant)"}'::jsonb),
    (v_u_exam_a,    'exams.a@sdicusasa.test',   v_pw_hash, '{"school_code":"SDICUSASA","role":"exam_officer"}'::jsonb,'{"full_name":"Sunita Rao (Exam Officer)"}'::jsonb),
    (v_u_adm_off_a, 'admissions.a@sdicusasa.test',v_pw_hash,'{"school_code":"SDICUSASA","role":"admission_officer"}'::jsonb,'{"full_name":"Anil Mishra (Admissions)"}'::jsonb),
    (v_u_teach_1,   'teacher1.a@sdicusasa.test',v_pw_hash, '{"school_code":"SDICUSASA","role":"teacher"}'::jsonb,'{"full_name":"Priya Nair"}'::jsonb),
    (v_u_teach_2,   'teacher2.a@sdicusasa.test',v_pw_hash, '{"school_code":"SDICUSASA","role":"teacher"}'::jsonb,'{"full_name":"Vikram Singh"}'::jsonb),
    (v_u_stu_1,     'student1.a@sdicusasa.test',v_pw_hash, '{"school_code":"SDICUSASA","role":"student"}'::jsonb,'{"full_name":"Aarav Kulkarni"}'::jsonb),
    (v_u_stu_2,     'student2.a@sdicusasa.test',v_pw_hash, '{"school_code":"SDICUSASA","role":"student"}'::jsonb,'{"full_name":"Ananya Kulkarni"}'::jsonb),
    (v_u_stu_3,     'student3.a@sdicusasa.test',v_pw_hash, '{"school_code":"SDICUSASA","role":"student"}'::jsonb,'{"full_name":"Kabir Mehta"}'::jsonb),
    (v_u_guard_1,   'parent.a@sdicusasa.test',  v_pw_hash, '{"school_code":"SDICUSASA","role":"guardian"}'::jsonb,'{"full_name":"Rajesh Kulkarni"}'::jsonb),
    (v_u_disabled,  'disabled.a@sdicusasa.test',v_pw_hash, '{"school_code":"SDICUSASA","role":"student"}'::jsonb,'{"full_name":"Disabled Fixture User"}'::jsonb),
    (v_u_admin_b,   'admin.b@vidyab.test',      v_pw_hash, '{"school_code":"VIDYATEST","role":"owner"}'::jsonb,'{"full_name":"School B Principal"}'::jsonb),
    (v_u_stu_b,     'student.b@vidyab.test',    v_pw_hash, '{"school_code":"VIDYATEST","role":"student"}'::jsonb,'{"full_name":"School B Student"}'::jsonb)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.profiles (id, email, full_name, phone, status)
  VALUES
    (v_u_admin_a,   'admin.a@sdicusasa.test',   'Principal Admin',            '+919000000001', 'active'),
    (v_u_acc_a,     'accounts.a@sdicusasa.test','Ramesh Verma (Accountant)',  '+919000000002', 'active'),
    (v_u_exam_a,    'exams.a@sdicusasa.test',   'Sunita Rao (Exam Officer)',  '+919000000003', 'active'),
    (v_u_adm_off_a, 'admissions.a@sdicusasa.test','Anil Mishra (Admissions)', '+919000000004', 'active'),
    (v_u_teach_1,   'teacher1.a@sdicusasa.test','Priya Nair',                 '+919000000005', 'active'),
    (v_u_teach_2,   'teacher2.a@sdicusasa.test','Vikram Singh',               '+919000000006', 'active'),
    (v_u_stu_1,     'student1.a@sdicusasa.test','Aarav Kulkarni',             '+919000000007', 'active'),
    (v_u_stu_2,     'student2.a@sdicusasa.test','Ananya Kulkarni',            '+919000000008', 'active'),
    (v_u_stu_3,     'student3.a@sdicusasa.test','Kabir Mehta',                '+919000000009', 'active'),
    (v_u_guard_1,   'parent.a@sdicusasa.test',  'Rajesh Kulkarni',            '+919000000010', 'active'),
    (v_u_disabled,  'disabled.a@sdicusasa.test','Disabled Fixture User',      '+919000000011', 'inactive'),
    (v_u_admin_b,   'admin.b@vidyab.test',      'School B Principal',         '+919000000021', 'active'),
    (v_u_stu_b,     'student.b@vidyab.test',    'School B Student',           '+919000000022', 'active')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.school_memberships (school_id, user_id, role, status, permissions)
  VALUES
    (v_school_a, v_u_admin_a,   'owner',             'active', '["*"]'::jsonb),
    (v_school_a, v_u_acc_a,     'accountant',        'active', '["finance.read","finance.manage","finance.refund","students.read"]'::jsonb),
    (v_school_a, v_u_exam_a,    'exam_officer',      'active', '["exams.manage","academics.manage","students.read"]'::jsonb),
    (v_school_a, v_u_adm_off_a, 'admission_officer', 'active', '["admissions.manage","students.read","students.manage"]'::jsonb),
    (v_school_a, v_u_teach_1,   'teacher',           'active', '["academics.teacher"]'::jsonb),
    (v_school_a, v_u_teach_2,   'teacher',           'active', '["academics.teacher"]'::jsonb),
    (v_school_a, v_u_stu_1,     'student',           'active', '[]'::jsonb),
    (v_school_a, v_u_stu_2,     'student',           'active', '[]'::jsonb),
    (v_school_a, v_u_stu_3,     'student',           'active', '[]'::jsonb),
    (v_school_a, v_u_guard_1,   'guardian',          'active', '[]'::jsonb),
    (v_school_a, v_u_disabled,  'student',           'suspended', '[]'::jsonb),
    (v_school_b, v_u_admin_b,   'owner',             'active', '["*"]'::jsonb),
    (v_school_b, v_u_stu_b,     'student',           'active', '[]'::jsonb)
  ON CONFLICT DO NOTHING;

  INSERT INTO public.login_identifiers (school_id, user_id, identifier_normalized, identifier_type)
  VALUES
    (v_school_a, v_u_admin_a,   'admin.a@sdicusasa.test', 'email'),
    (v_school_a, v_u_admin_a,   'admin-demo-01',          'staff_code'),
    (v_school_a, v_u_acc_a,     'accounts.a@sdicusasa.test', 'email'),
    (v_school_a, v_u_acc_a,     'acc-demo-01',            'staff_code'),
    (v_school_a, v_u_teach_1,   'emp-demo-001',           'employee_code'),
    (v_school_a, v_u_teach_1,   'teacher1.a@sdicusasa.test','email'),
    (v_school_a, v_u_teach_2,   'emp-demo-002',           'employee_code'),
    (v_school_a, v_u_stu_1,     'adm-demo-001',           'admission_number'),
    (v_school_a, v_u_stu_2,     'adm-demo-002',           'admission_number'),
    (v_school_a, v_u_stu_3,     'adm-demo-003',           'admission_number'),
    (v_school_a, v_u_guard_1,   'parent.a@sdicusasa.test', 'email'),
    (v_school_a, v_u_guard_1,   '9000000010',             'phone'),
    (v_school_b, v_u_admin_b,   'admin.b@vidyab.test',    'email'),
    (v_school_b, v_u_stu_b,     'adm-b-001',              'admission_number')
  ON CONFLICT DO NOTHING;

  -- 3. Academic Sessions (Archived, Active, Draft) + Classes + Offerings + Sections + Subjects
  INSERT INTO public.academic_sessions (id, school_id, name, start_date, end_date, status, is_default)
  VALUES
    (v_sess_prev, v_school_a, '2025-26', '2025-04-01', '2026-03-31', 'archived', false),
    (v_sess_curr, v_school_a, '2026-27', '2026-04-01', '2027-03-31', 'active',   true),
    (v_sess_next, v_school_a, '2027-28', '2027-04-01', '2028-03-31', 'draft',    false),
    (v_sess_b,    v_school_b, '2026-27', '2026-04-01', '2027-03-31', 'active',   true)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.classes (id, school_id, code, name, numeric_grade, display_order, is_terminal, next_class_id)
  VALUES
    (v_cls_12, v_school_a, 'CLS-12', 'Class 12', 12, 12, true, NULL),
    (v_cls_10, v_school_a, 'CLS-10', 'Class 10', 10, 10, false, NULL),
    (v_cls_7,  v_school_a, 'CLS-07', 'Class 7',  7,  7,  false, v_cls_10),
    (v_cls_6,  v_school_a, 'CLS-06', 'Class 6',  6,  6,  false, v_cls_7),
    (v_cls_nurs,v_school_a,'CLS-NUR','Nursery',  -2, 1,  false, v_cls_6),
    (v_cls_b6, v_school_b, 'CLS-B6', 'Class 6',  6,  1,  false, NULL)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.streams (id, school_id, code, name)
  VALUES
    (v_stream_gen, v_school_a, 'GEN', 'General'),
    (v_stream_sci, v_school_a, 'SCI', 'Science')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.class_offerings (id, school_id, academic_session_id, class_id, stream_id, capacity)
  VALUES
    (v_off_6_prev,  v_school_a, v_sess_prev, v_cls_6,  v_stream_gen, 80),
    (v_off_6_curr,  v_school_a, v_sess_curr, v_cls_6,  v_stream_gen, 80),
    (v_off_7_curr,  v_school_a, v_sess_curr, v_cls_7,  v_stream_gen, 80),
    (v_off_10_curr, v_school_a, v_sess_curr, v_cls_10, v_stream_gen, 80),
    (v_off_12_curr, v_school_a, v_sess_curr, v_cls_12, v_stream_sci, 60),
    (v_off_7_next,  v_school_a, v_sess_next, v_cls_7,  v_stream_gen, 80),
    (v_off_b6,      v_school_b, v_sess_b,    v_cls_b6, NULL,         40)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.sections (id, school_id, class_offering_id, name, capacity, room_number)
  VALUES
    (v_sec_6a_prev, v_school_a, v_off_6_prev,  'A', 40, 'R-101'),
    (v_sec_6a_curr, v_school_a, v_off_6_curr,  'A', 40, 'R-102'),
    (v_sec_7a_curr, v_school_a, v_off_7_curr,  'A', 40, 'R-201'),
    (v_sec_7b_curr, v_school_a, v_off_7_curr,  'B', 40, 'R-202'),
    (v_sec_12a_curr,v_school_a, v_off_12_curr, 'A', 40, 'R-301'),
    (v_sec_7a_next, v_school_a, v_off_7_next,  'A', 40, 'R-201'),
    (v_sec_b6a,     v_school_b, v_off_b6,      'A', 40, 'B-101')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.subjects (id, school_id, code, name)
  VALUES
    (v_sub_math, v_school_a, 'MATH', 'Mathematics'),
    (v_sub_sci,  v_school_a, 'SCI',  'Science'),
    (v_sub_eng,  v_school_a, 'ENG',  'English')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.class_subjects (school_id, class_offering_id, subject_id, max_marks, pass_marks)
  VALUES
    (v_school_a, v_off_7_curr, v_sub_math, 100, 33),
    (v_school_a, v_off_7_curr, v_sub_sci,  100, 33),
    (v_school_a, v_off_7_curr, v_sub_eng,  100, 33),
    (v_school_a, v_off_6_curr, v_sub_math, 100, 33)
  ON CONFLICT DO NOTHING;

  -- 4. Teachers & Scoped Allocations (Teacher 1 -> 7-A Math; Teacher 2 -> 6-A Math ONLY)
  INSERT INTO public.teachers (
    id, school_id, profile_id, employee_code, first_name, last_name,
    date_of_birth, gender, phone, qualification, specialization, experience_years,
    joining_date, address_line1, city, state, pincode
  ) VALUES
    (v_teacher_1, v_school_a, v_u_teach_1, 'EMP-DEMO-001', 'Priya', 'Nair', '1988-05-14', 'female', '+919000000005', 'M.Sc., B.Ed.', 'Mathematics', 8, '2020-07-01', 'Civil Lines', 'Firozabad', 'UP', '283203'),
    (v_teacher_2, v_school_a, v_u_teach_2, 'EMP-DEMO-002', 'Vikram', 'Singh', '1985-11-02', 'male', '+919000000006', 'M.A., B.Ed.', 'Science', 10, '2018-04-01', 'Suhag Nagar', 'Firozabad', 'UP', '283203')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.teacher_allocations (school_id, teacher_id, academic_session_id, class_offering_id, section_id, subject_id, assignment_type)
  VALUES
    (v_school_a, v_teacher_1, v_sess_curr, v_off_7_curr, v_sec_7a_curr, v_sub_math, 'class_teacher'),
    (v_school_a, v_teacher_1, v_sess_curr, v_off_7_curr, v_sec_7a_curr, v_sub_sci,  'subject_teacher'),
    (v_school_a, v_teacher_2, v_sess_curr, v_off_6_curr, v_sec_6a_curr, v_sub_math, 'class_teacher')
  ON CONFLICT DO NOTHING;

  -- 5. Permanent Students, Verified Guardian & Annual Enrollments
  INSERT INTO public.students (
    id, school_id, profile_id, admission_number, first_name, last_name,
    date_of_birth, gender, blood_group, initial_admitted_at, contact_phone,
    address_line1, city, state, pincode, identity_status
  ) VALUES
    (v_student_1, v_school_a, v_u_stu_1, 'ADM-DEMO-001', 'Aarav',  'Kulkarni', '2013-08-12', 'male',   'O+', '2025-04-05', '+919000000010', 'Sector 4', 'Firozabad', 'UP', '283203', 'active'),
    (v_student_2, v_school_a, v_u_stu_2, 'ADM-DEMO-002', 'Ananya', 'Kulkarni', '2014-09-20', 'female', 'A+', '2026-04-05', '+919000000010', 'Sector 4', 'Firozabad', 'UP', '283203', 'active'),
    (v_student_3, v_school_a, v_u_stu_3, 'ADM-DEMO-003', 'Kabir',  'Mehta',    '2008-03-10', 'male',   'B+', '2024-04-01', '+919000000009', 'Station Road', 'Firozabad', 'UP', '283203', 'active'),
    (v_student_b, v_school_b, v_u_stu_b, 'ADM-B-001',    'Rohan',  'Gupta',    '2014-01-15', 'male',   'B+', '2026-04-02', '+919000000022', 'Main Market', 'Agra', 'UP', '282001', 'active')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.guardians (id, school_id, profile_id, full_name, email, phone, occupation)
  VALUES
    (v_guard_1, v_school_a, v_u_guard_1, 'Rajesh Kulkarni', 'parent.a@sdicusasa.test', '+919000000010', 'Engineer')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.student_guardians (school_id, student_id, guardian_id, relationship, verification_status, access_scope, is_primary, verified_by, verified_at)
  VALUES
    (v_school_a, v_student_1, v_guard_1, 'father', 'verified', 'full', true, v_u_admin_a, now()),
    (v_school_a, v_student_2, v_guard_1, 'father', 'verified', 'full', true, v_u_admin_a, now())
  ON CONFLICT DO NOTHING;

  INSERT INTO public.student_enrollments (id, school_id, student_id, academic_session_id, class_offering_id, section_id, roll_number, status, entry_type)
  VALUES
    (v_enr_s1_prev, v_school_a, v_student_1, v_sess_prev, v_off_6_prev,  v_sec_6a_prev,  '12', 'completed', 'new_admission'),
    (v_enr_s1_curr, v_school_a, v_student_1, v_sess_curr, v_off_7_curr,  v_sec_7a_curr,  '08', 'active',    'promotion'),
    (v_enr_s2_curr, v_school_a, v_student_2, v_sess_curr, v_off_6_curr,  v_sec_6a_curr,  '03', 'active',    'new_admission'),
    (v_enr_s3_curr, v_school_a, v_student_3, v_sess_curr, v_off_12_curr, v_sec_12a_curr, '01', 'active',    'promotion'),
    (v_enr_sb_curr, v_school_b, v_student_b, v_sess_b,    v_off_b6,      v_sec_b6a,      '01', 'active',    'new_admission')
  ON CONFLICT (id) DO NOTHING;

  -- 6. Sample Attendance & Exams (Published vs Draft)
  INSERT INTO public.attendance (school_id, enrollment_id, academic_session_id, attendance_date, status, recorded_by)
  VALUES
    (v_school_a, v_enr_s1_curr, v_sess_curr, '2026-12-01', 'present', v_u_teach_1),
    (v_school_a, v_enr_s1_curr, v_sess_curr, '2026-12-02', 'present', v_u_teach_1),
    (v_school_a, v_enr_s2_curr, v_sess_curr, '2026-12-01', 'absent',  v_u_teach_2)
  ON CONFLICT DO NOTHING;

  INSERT INTO public.exams (id, school_id, academic_session_id, name, exam_type, start_date, end_date, status, is_published, published_at, published_by, publish_version)
  VALUES
    (v_exam_pub,   v_school_a, v_sess_curr, 'Half-Yearly Examination 2026', 'half_yearly', '2026-09-10', '2026-09-22', 'published', true, now(), v_u_exam_a, 1),
    (v_exam_draft, v_school_a, v_sess_curr, 'Pre-Annual Unit Test (Draft)', 'unit_test',   '2026-12-05', '2026-12-10', 'draft',     false, NULL, NULL, 0)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.exam_subjects (id, school_id, exam_id, class_offering_id, subject_id, max_marks, pass_marks)
  VALUES
    (v_exsub_math_pub,  v_school_a, v_exam_pub,   v_off_7_curr, v_sub_math, 100, 33),
    (v_exsub_sci_draft, v_school_a, v_exam_draft, v_off_7_curr, v_sub_sci,  50,  17)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.student_marks (school_id, exam_subject_id, enrollment_id, marks_obtained, assessment_status, submission_state, grade, entered_by)
  VALUES
    (v_school_a, v_exsub_math_pub,  v_enr_s1_curr, 88.00, 'present', 'published', 'A', v_u_teach_1),
    (v_school_a, v_exsub_sci_draft, v_enr_s1_curr, 42.00, 'present', 'draft',     'A', v_u_teach_1)
  ON CONFLICT DO NOTHING;

  INSERT INTO public.report_cards (school_id, exam_id, enrollment_id, publish_version, snapshot_json, published_by)
  VALUES (
    v_school_a, v_exam_pub, v_enr_s1_curr, 1,
    jsonb_build_object(
      'studentName', 'Aarav Kulkarni',
      'admissionNumber', 'ADM-DEMO-001',
      'examName', 'Half-Yearly Examination 2026',
      'percentage', 88,
      'subjects', jsonb_build_array(jsonb_build_object('subject', 'Mathematics', 'maxMarks', 100, 'obtained', 88, 'grade', 'A', 'status', 'present'))
    ),
    v_u_exam_a
  ) ON CONFLICT DO NOTHING;

  -- 7. Integer-Paise Fees, Historical Dues & Cash Receipt
  INSERT INTO public.fee_categories (id, school_id, code, name, description)
  VALUES
    (v_cat_tuition, v_school_a, 'TUITION', 'Monthly Tuition Fee', 'Regular academic tuition'),
    (v_cat_exam,    v_school_a, 'EXAM',    'Examination Fee',     'Term examination charge')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.fee_structures (id, school_id, academic_session_id, class_offering_id, fee_category_id, amount_paise, frequency, due_date)
  VALUES
    (v_fs_7_tuit, v_school_a, v_sess_curr, v_off_7_curr, v_cat_tuition, 120000, 'monthly',  '2026-04-10'),
    (v_fs_7_exam, v_school_a, v_sess_curr, v_off_7_curr, v_cat_exam,     50000, 'term',     '2026-09-01')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.student_fees (id, school_id, student_id, enrollment_id, academic_session_id, fee_structure_id, fee_category_id, period_key, month_label, description_snapshot, amount_paise, paid_paise, status, due_date)
  VALUES
    (v_sf_old_due,  v_school_a, v_student_1, v_enr_s1_prev, v_sess_prev, NULL,        v_cat_tuition, '2026-03', 'March 2026 (Prior Due)', 'Tuition Fee 2025-26 Arrear', 200000,  50000, 'partial', '2026-03-10'),
    (v_sf_apr_tuit, v_school_a, v_student_1, v_enr_s1_curr, v_sess_curr, v_fs_7_tuit, v_cat_tuition, '2026-04', 'April 2026',             'April Tuition 2026-27',      120000, 120000, 'paid',    '2026-04-10'),
    (v_sf_may_tuit, v_school_a, v_student_1, v_enr_s1_curr, v_sess_curr, v_fs_7_tuit, v_cat_tuition, '2026-05', 'May 2026',               'May Tuition 2026-27',        120000,      0, 'due',     '2026-05-10'),
    (v_sf_exam_fee, v_school_a, v_student_1, v_enr_s1_curr, v_sess_curr, v_fs_7_exam, v_cat_exam,    'TERM-1',  'Half-Yearly Exam Fee',   'Half-Yearly Exam 2026-27',    50000,      0, 'due',     '2026-09-01')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.fee_payments (id, school_id, student_id, payer_profile_id, method, environment, amount_paise, status, collected_by, collection_date, idempotency_key, remarks)
  VALUES
    (v_pay_cash, v_school_a, v_student_1, v_u_guard_1, 'cash', 'test', 170000, 'posted', v_u_acc_a, '2026-04-06', 'seed-cash-pay-001', 'April tuition + ₹500 toward prior session balance')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.payment_allocations (school_id, payment_id, student_fee_id, amount_paise)
  VALUES
    (v_school_a, v_pay_cash, v_sf_apr_tuit, 120000),
    (v_school_a, v_pay_cash, v_sf_old_due,   50000)
  ON CONFLICT DO NOTHING;

  INSERT INTO public.receipts (school_id, payment_id, receipt_number, snapshot_json)
  VALUES (
    v_school_a, v_pay_cash, 'SDIC-2026-00001',
    jsonb_build_object(
      'receiptNumber', 'SDIC-2026-00001',
      'studentName', 'Aarav Kulkarni',
      'admissionNumber', 'ADM-DEMO-001',
      'method', 'cash',
      'amountPaise', 170000,
      'allocations', jsonb_build_array(
        jsonb_build_object('label', 'April Tuition 2026-27', 'amountPaise', 120000),
        jsonb_build_object('label', 'Tuition Fee 2025-26 Arrear', 'amountPaise', 50000)
      )
    )
  ) ON CONFLICT DO NOTHING;

  INSERT INTO public.number_sequences (school_id, scope, prefix, last_value)
  VALUES (v_school_a, 'receipt', 'SDIC-2026-', 1)
  ON CONFLICT (school_id, scope, prefix) DO NOTHING;

  -- 8. Timetable, Homework, Notices, Events, Holidays & Gallery
  INSERT INTO public.school_periods (id, school_id, name, period_order, start_time, end_time, is_break)
  VALUES (v_period_1, v_school_a, 'Period 1', 1, '08:00', '08:45', false)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.timetable_slots (school_id, academic_session_id, section_id, period_id, day_of_week, subject_id, teacher_id, room_label)
  VALUES (v_school_a, v_sess_curr, v_sec_7a_curr, v_period_1, 1, v_sub_math, v_teacher_1, 'R-201')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.homework (school_id, academic_session_id, section_id, subject_id, teacher_id, title, instructions, due_date, status)
  VALUES (v_school_a, v_sess_curr, v_sec_7a_curr, v_sub_math, v_teacher_1, 'Fractions & Decimals Practice', 'Solve Exercise 2.1 Questions 1 to 10 in your Mathematics notebook.', '2026-12-15', 'published')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.notices (school_id, academic_session_id, title, content, category, target_audience, is_important, status, author_id)
  VALUES
    (v_school_a, v_sess_curr, 'Admissions Open for Session 2026–27', 'Online and campus admission applications are invited for Nursery through Class 12.', 'Admissions', 'public', true, 'published', v_u_admin_a),
    (v_school_a, v_sess_curr, 'Student Half-Yearly PTM Schedule', 'Parents and students are requested to attend the Saturday review meeting from 9 AM to 1 PM.', 'Academic', 'students', false, 'published', v_u_admin_a),
    (v_school_a, v_sess_curr, 'Internal Staff Moderation Draft', 'Confidential faculty note for internal marks audit — never expose publicly.', 'Staff', 'teachers', false, 'draft', v_u_admin_a)
  ON CONFLICT DO NOTHING;

  INSERT INTO public.events (school_id, title, description, start_date, venue, target_audience, is_published, created_by)
  VALUES
    (v_school_a, 'Annual Science Exhibition 2026', 'Student innovation showcase open to parents and guests.', '2026-12-20', 'School Auditorium', 'public', true, v_u_admin_a),
    (v_school_a, 'Unpublished Planning Retreat', 'Draft internal event.', '2027-01-10', 'Conference Hall', 'teachers', false, v_u_admin_a)
  ON CONFLICT DO NOTHING;

  INSERT INTO public.holidays (school_id, academic_session_id, name, start_date, description, is_published)
  VALUES (v_school_a, v_sess_curr, 'Winter Break', '2026-12-25', 'Winter vacation for all classes.', true)
  ON CONFLICT DO NOTHING;

  INSERT INTO public.gallery_albums (id, school_id, title, description, category, cover_image_url, is_published, created_by)
  VALUES (v_album_1, v_school_a, 'Campus & Academic Life', 'Moments from classrooms, laboratories, and campus activities.', 'Campus', '/images/school-campus.png', true, v_u_admin_a)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.notifications (school_id, user_id, title, message, type, link)
  VALUES
    (v_school_a, v_u_stu_1,   'Report Card Published', 'Your Half-Yearly Examination 2026 result is now available.', 'info', '/student/results'),
    (v_school_a, v_u_guard_1, 'Fee Receipt Issued', 'Receipt SDIC-2026-00001 for ₹1,700 has been recorded.', 'success', '/parent')
  ON CONFLICT DO NOTHING;

END
$$;

COMMIT;
