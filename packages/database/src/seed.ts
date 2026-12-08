import {
  db,
  closeDatabasePool,
  users,
  academicSessions,
  classes,
  subjects,
  teachers,
  teacherAllocations,
  students,
  attendance,
  feeCategories,
  feeStructures,
  studentFees,
  feePayments,
  exams,
  examSubjects,
  studentMarks,
  admissions,
  notices,
  holidays,
  events,
} from './index';
import bcrypt from 'bcrypt';
import { eq, and } from 'drizzle-orm';

// Realistic Indian Names Dataset
const FIRST_NAMES_MALE = [
  'Aarav', 'Vivaan', 'Aditya', 'Vihaan', 'Arjun', 'Sai', 'Reyansh', 'Ayaan', 'Krishna', 'Ishaan',
  'Shaurya', 'Atharva', 'Advik', 'Pranav', 'Advaith', 'Aaryan', 'Dhruv', 'Kabir', 'Rohan', 'Rudra',
  'Ayush', 'Harsh', 'Manish', 'Suresh', 'Ramesh', 'Alok', 'Deepak', 'Sanjay', 'Vikas', 'Amit',
  'Rajesh', 'Anil', 'Manoj', 'Pramod', 'Sunil', 'Santosh', 'Dharmendra', 'Ashok', 'Satendra', 'Pankaj',
  'Mukesh', 'Brijesh', 'Chandresh', 'Devendra', 'Girish', 'Harendra', 'Jagdish', 'Kamlesh', 'Lalit', 'Mahesh',
];

const FIRST_NAMES_FEMALE = [
  'Aadhya', 'Ananya', 'Diya', 'Gauri', 'Isha', 'Kavya', 'Khushi', 'Navya', 'Pari', 'Prisha',
  'Riya', 'Saanvi', 'Sara', 'Shreya', 'Sneha', 'Tanvi', 'Vanya', 'Zoya', 'Pooja', 'Neha',
  'Priya', 'Komal', 'Sunita', 'Anita', 'Geeta', 'Sangeeta', 'Manju', 'Rekha', 'Seema', 'Kiran',
  'Rashmi', 'Divya', 'Meenakshi', 'Archana', 'Vandana', 'Pushpa', 'Urmila', 'Shanti', 'Radha', 'Kusum',
];

const LAST_NAMES = [
  'Singh', 'Yadav', 'Verma', 'Gupta', 'Sharma', 'Pandey', 'Tiwari', 'Mishra', 'Dubey', 'Chauhan',
  'Maurya', 'Patel', 'Tripathi', 'Upadhyay', 'Gautam', 'Kushwaha', 'Shukla', 'Rai', 'Bind', 'Rajbhar',
  'Pal', 'Prajapati', 'Gond', 'Chaudhary', 'Dwivedi', 'Goswami', 'Chaurasia', 'Srivastava', 'Pathak', 'Thakur',
];

const TEACHER_SPECIALIZATIONS = [
  { subject: 'Hindi Literature', qual: 'M.A. (Hindi), B.Ed' },
  { subject: 'English Language', qual: 'M.A. (English), B.Ed' },
  { subject: 'Mathematics', qual: 'M.Sc. (Maths), B.Ed' },
  { subject: 'Physics', qual: 'M.Sc. (Physics), B.Ed' },
  { subject: 'Chemistry', qual: 'M.Sc. (Chemistry), B.Ed' },
  { subject: 'Biology', qual: 'M.Sc. (Botany/Zoology), B.Ed' },
  { subject: 'Social Science', qual: 'M.A. (History/Pol.Sc), B.Ed' },
  { subject: 'Economics', qual: 'M.A. (Economics), B.Ed' },
  { subject: 'Accountancy & Commerce', qual: 'M.Com, B.Ed' },
  { subject: 'Computer Science', qual: 'MCA, B.Ed' },
  { subject: 'Physical Education & Sports', qual: 'M.P.Ed' },
  { subject: 'Sanskrit', qual: 'Acharya, B.Ed' },
  { subject: 'Art & Drawing', qual: 'M.F.A.' },
  { subject: 'Environmental Studies (EVS)', qual: 'B.Sc., B.Ed' },
];

function getRandomItem<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function getRandomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export async function seed() {
  console.log('🌱 Starting database seeding for SDICUSASA SMS (Zero-Section Architecture)...');

  // Precompute secure bcrypt hashes
  console.log('🔑 Generating secure credential hashes...');
  const adminHash = await bcrypt.hash('Admin@12345', 10);
  const teacherHash = await bcrypt.hash('Teacher@2026', 10);
  const studentHash = await bcrypt.hash('Student@2026', 10);

  // =========================================================================
  // 1. ADMIN USER
  // =========================================================================
  console.log('1. Seeding Single Administrator Account...');
  let adminUser = await db.query.users.findFirst({
    where: eq(users.email, 'admin@sdicusasa.edu.in'),
  });

  const initialAdminPass = process.env.ADMIN_INITIAL_PASSWORD || 'Admin@12345';
  const resolvedAdminHash = await bcrypt.hash(initialAdminPass, 10);

  if (!adminUser) {
    const [insertedAdmin] = await db
      .insert(users)
      .values({
        email: 'admin@sdicusasa.edu.in',
        passwordHash: resolvedAdminHash,
        role: 'admin',
        status: 'active',
      })
      .returning();
    adminUser = insertedAdmin;
    console.log('   ✅ Administrator account initialized.');
  } else {
    console.log('   ℹ️ Administrator account already exists. Preserving existing password hash.');
  }

  // =========================================================================
  // 2. ACADEMIC SESSION
  // =========================================================================
  console.log('2. Seeding Academic Session 2026-27...');
  let currentSession = await db.query.academicSessions.findFirst({
    where: eq(academicSessions.name, '2026-27'),
  });

  if (!currentSession) {
    const [inserted] = await db
      .insert(academicSessions)
      .values({
        name: '2026-27',
        startDate: '2026-04-01',
        endDate: '2027-03-31',
        isCurrent: true,
      })
      .returning();
    currentSession = inserted;
  }

  // =========================================================================
  // 3. CORE CLASSES (CLASS 1 TO CLASS 12 ONLY - NO SECTIONS)
  // =========================================================================
  console.log('3. Seeding Core Classes (Class 1 to Class 12)...');
  const classDefs = [
    { name: 'Class 1', numericGrade: 1, stream: 'General', displayOrder: 1 },
    { name: 'Class 2', numericGrade: 2, stream: 'General', displayOrder: 2 },
    { name: 'Class 3', numericGrade: 3, stream: 'General', displayOrder: 3 },
    { name: 'Class 4', numericGrade: 4, stream: 'General', displayOrder: 4 },
    { name: 'Class 5', numericGrade: 5, stream: 'General', displayOrder: 5 },
    { name: 'Class 6', numericGrade: 6, stream: 'General', displayOrder: 6 },
    { name: 'Class 7', numericGrade: 7, stream: 'General', displayOrder: 7 },
    { name: 'Class 8', numericGrade: 8, stream: 'General', displayOrder: 8 },
    { name: 'Class 9', numericGrade: 9, stream: 'General', displayOrder: 9 },
    { name: 'Class 10', numericGrade: 10, stream: 'General', displayOrder: 10 },
    { name: 'Class 11', numericGrade: 11, stream: 'General', displayOrder: 11 },
    { name: 'Class 12', numericGrade: 12, stream: 'General', displayOrder: 12 },
  ];

  for (const def of classDefs) {
    await db
      .insert(classes)
      .values({
        name: def.name as any,
        numericGrade: def.numericGrade,
        stream: def.stream as any,
        displayOrder: def.displayOrder,
        status: 'active',
      })
      .onConflictDoNothing();
  }

  const allDbClasses = await db.query.classes.findMany({
    orderBy: (cls, { asc }) => [asc(cls.numericGrade), asc(cls.displayOrder)],
  });

  // =========================================================================
  // 4. CURRICULUM SUBJECTS PER CLASS
  // =========================================================================
  console.log('4. Seeding Curriculum Subjects per Class...');
  for (const cls of allDbClasses) {
    let classSubjects: Array<{ name: string; code: string; isOptional: boolean }> = [];

    if (cls.numericGrade <= 5) {
      classSubjects = [
        { name: 'Hindi (हिंदी)', code: `PRI-HIN-${cls.numericGrade}`, isOptional: false },
        { name: 'English (अंग्रेज़ी)', code: `PRI-ENG-${cls.numericGrade}`, isOptional: false },
        { name: 'Mathematics (गणित)', code: `PRI-MAT-${cls.numericGrade}`, isOptional: false },
        { name: 'Environmental Studies (EVS)', code: `PRI-EVS-${cls.numericGrade}`, isOptional: false },
        { name: 'Drawing & Moral Science', code: `PRI-ART-${cls.numericGrade}`, isOptional: true },
      ];
    } else if (cls.numericGrade <= 8) {
      classSubjects = [
        { name: 'Hindi (हिंदी)', code: `MID-HIN-${cls.numericGrade}`, isOptional: false },
        { name: 'English (अंग्रेज़ी)', code: `MID-ENG-${cls.numericGrade}`, isOptional: false },
        { name: 'Mathematics (गणित)', code: `MID-MAT-${cls.numericGrade}`, isOptional: false },
        { name: 'Science (विज्ञान)', code: `MID-SCI-${cls.numericGrade}`, isOptional: false },
        { name: 'Social Science (सामाजिक विज्ञान)', code: `MID-SST-${cls.numericGrade}`, isOptional: false },
        { name: 'Sanskrit (संस्कृत)', code: `MID-SAN-${cls.numericGrade}`, isOptional: false },
        { name: 'Computer Science', code: `MID-CS-${cls.numericGrade}`, isOptional: true },
      ];
    } else if (cls.numericGrade <= 10) {
      classSubjects = [
        { name: 'Hindi (हिंदी)', code: `HS-HIN-${cls.numericGrade}`, isOptional: false },
        { name: 'English (अंग्रेज़ी)', code: `HS-ENG-${cls.numericGrade}`, isOptional: false },
        { name: 'Mathematics (गणित)', code: `HS-MAT-${cls.numericGrade}`, isOptional: false },
        { name: 'Science (विज्ञान - Physics, Chem, Bio)', code: `HS-SCI-${cls.numericGrade}`, isOptional: false },
        { name: 'Social Science (सामाजिक विज्ञान)', code: `HS-SST-${cls.numericGrade}`, isOptional: false },
        { name: 'Computer Applications', code: `HS-CS-${cls.numericGrade}`, isOptional: true },
      ];
    } else {
      classSubjects = [
        { name: 'General Hindi (सामान्य हिंदी)', code: `INT-HIN-${cls.numericGrade}`, isOptional: false },
        { name: 'English Core (अंग्रेज़ी)', code: `INT-ENG-${cls.numericGrade}`, isOptional: false },
        { name: 'Physics (भौतिक विज्ञान)', code: `INT-PHY-${cls.numericGrade}`, isOptional: false },
        { name: 'Chemistry (रसायन विज्ञान)', code: `INT-CHEM-${cls.numericGrade}`, isOptional: false },
        { name: 'Mathematics (गणित)', code: `INT-MAT-${cls.numericGrade}`, isOptional: true },
        { name: 'Biology (जीव विज्ञान)', code: `INT-BIO-${cls.numericGrade}`, isOptional: true },
        { name: 'Economics (अर्थशास्त्र)', code: `INT-ECO-${cls.numericGrade}`, isOptional: true },
      ];
    }

    for (const sub of classSubjects) {
      await db
        .insert(subjects)
        .values({
          classId: cls.id,
          name: sub.name,
          code: sub.code,
          isOptional: sub.isOptional,
        })
        .onConflictDoNothing();
    }
  }

  const allDbSubjects = await db.query.subjects.findMany();

  // =========================================================================
  // 5. 100 TEACHING FACULTY (EMP0001 TO EMP0100)
  // =========================================================================
  console.log('5. Seeding 100 Teaching Faculty Accounts (EMP0001 to EMP0100)...');
  const teacherRecords: any[] = [];

  for (let i = 1; i <= 100; i++) {
    const code = `EMP${String(i).padStart(4, '0')}`;
    const email = `teacher.${code.toLowerCase()}@sdicusasa.edu.in`;
    const isFemale = i % 3 === 0;
    const firstName = isFemale ? FIRST_NAMES_FEMALE[i % FIRST_NAMES_FEMALE.length] : FIRST_NAMES_MALE[i % FIRST_NAMES_MALE.length];
    const lastName = LAST_NAMES[i % LAST_NAMES.length];
    const spec = TEACHER_SPECIALIZATIONS[i % TEACHER_SPECIALIZATIONS.length];

    // Seed or update user
    let user = await db.query.users.findFirst({
      where: eq(users.email, email),
    });

    if (!user) {
      const [newU] = await db
        .insert(users)
        .values({
          email,
          passwordHash: teacherHash,
          role: 'teacher',
          status: 'active',
        })
        .returning();
      user = newU;
    }

    // Seed or update teacher profile
    let teacher = await db.query.teachers.findFirst({
      where: eq(teachers.employeeCode, code),
    });

    if (!teacher) {
      const [newT] = await db
        .insert(teachers)
        .values({
          userId: user.id,
          employeeCode: code,
          firstName,
          lastName,
          gender: isFemale ? 'female' : 'male',
          dateOfBirth: `19${getRandomInt(75, 95)}-${String(getRandomInt(1, 12)).padStart(2, '0')}-${String(getRandomInt(1, 28)).padStart(2, '0')}`,
          joiningDate: `20${getRandomInt(16, 25)}-07-01`,
          qualification: spec.qual,
          specialization: spec.subject,
          experienceYears: getRandomInt(2, 18),
          phone: `9454${String(100000 + i).slice(0, 6)}`,
          addressLine1: `Faculty Quarter ${i}, SDIC Usasa Campus`,
          city: 'Ballia',
          state: 'Uttar Pradesh',
          pincode: '277124',
          status: 'active',
        })
        .returning();
      teacher = newT;
    }

    teacherRecords.push(teacher);
  }

  // =========================================================================
  // 6. REALISTIC TEACHER-CLASS ALLOCATIONS (1, 2, 3+ CLASSES)
  // =========================================================================
  console.log('6. Assigning Teachers to Classes (Classes 1 to 12)...');
  let teacherAllocCount = 0;

  for (let idx = 0; idx < teacherRecords.length; idx++) {
    const t = teacherRecords[idx];

    let classIndices: number[] = [];
    if (idx < 40) {
      classIndices = [idx % allDbClasses.length];
    } else if (idx < 80) {
      classIndices = [idx % allDbClasses.length, (idx + 4) % allDbClasses.length];
    } else {
      classIndices = [idx % allDbClasses.length, (idx + 3) % allDbClasses.length, (idx + 6) % allDbClasses.length];
    }

    for (const cIdx of classIndices) {
      const cls = allDbClasses[cIdx];
      const classSubjs = allDbSubjects.filter((s) => s.classId === cls.id);
      const chosenSub = classSubjs.length > 0 ? classSubjs[idx % classSubjs.length] : null;

      try {
        await db
          .insert(teacherAllocations)
          .values({
            teacherId: t.id,
            classId: cls.id,
            subjectId: chosenSub ? chosenSub.id : undefined,
            academicSessionId: currentSession.id,
          })
          .onConflictDoNothing();
        teacherAllocCount++;
      } catch {
        // Ignore duplicate allocation
      }
    }
  }

  // =========================================================================
  // 7. 600 STUDENTS ACROSS CLASSES 1 TO 12 (50 STUDENTS PER CLASS)
  // =========================================================================
  console.log('7. Seeding 600 Enrolled Students (50 per Class across Classes 1–12)...');
  const studentRecords: any[] = [];
  let globalStudentNum = 1;

  for (const cls of allDbClasses) {
    const studentsPerClass = 50;

    for (let s = 1; s <= studentsPerClass; s++) {
      const admNo = `ADM2026${String(globalStudentNum).padStart(4, '0')}`;
      const email = `student.${admNo.toLowerCase()}@sdicusasa.edu.in`;
      const isFemale = (globalStudentNum + s) % 2 === 0;
      const firstName = isFemale
        ? FIRST_NAMES_FEMALE[(globalStudentNum + s) % FIRST_NAMES_FEMALE.length]
        : FIRST_NAMES_MALE[(globalStudentNum + s) % FIRST_NAMES_MALE.length];
      const lastName = LAST_NAMES[(globalStudentNum + s) % LAST_NAMES.length];
      const fatherFirst = FIRST_NAMES_MALE[(globalStudentNum + s + 3) % FIRST_NAMES_MALE.length];
      const rollNumber = String(s);

      // Seed student user
      let user = await db.query.users.findFirst({
        where: eq(users.email, email),
      });

      if (!user) {
        const [newU] = await db
          .insert(users)
          .values({
            email,
            passwordHash: studentHash,
            role: 'student',
            status: 'active',
          })
          .returning();
        user = newU;
      }

      // Seed student profile
      let student = await db.query.students.findFirst({
        where: eq(students.admissionNumber, admNo),
      });

      if (!student) {
        const [newStu] = await db
          .insert(students)
          .values({
            userId: user.id,
            admissionNumber: admNo,
            rollNumber,
            firstName,
            lastName,
            dateOfBirth: `20${String(18 - cls.numericGrade).padStart(2, '0')}-${String(getRandomInt(1, 12)).padStart(2, '0')}-${String(getRandomInt(1, 28)).padStart(2, '0')}`,
            gender: isFemale ? 'female' : 'male',
            bloodGroup: getRandomItem(['O+', 'A+', 'B+', 'AB+', 'O-']),
            category: getRandomItem(['Gen', 'OBC', 'SC', 'EWS']),
            academicSessionId: currentSession.id,
            classId: cls.id,
            stream: cls.stream,
            admissionDate: '2026-04-05',
            contactPhone: `9889${String(100000 + globalStudentNum).slice(0, 6)}`,
            addressLine1: `Village Usasa, Post Sikandarpur`,
            city: 'Ballia',
            state: 'Uttar Pradesh',
            pincode: '277124',
            fatherName: `${fatherFirst} ${lastName}`,
            fatherOccupation: getRandomItem(['Farmer / Agriculture', 'Business', 'Teacher', 'Government Service', 'Defense']),
            fatherPhone: `9454${String(200000 + globalStudentNum).slice(0, 6)}`,
            motherName: `${getRandomItem(FIRST_NAMES_FEMALE)} Devi`,
            emergencyContact: `9889${String(100000 + globalStudentNum).slice(0, 6)}`,
            status: 'active',
          })
          .returning();
        student = newStu;
      }

      studentRecords.push(student);
      globalStudentNum++;
    }
  }

  // =========================================================================
  // 8. DAILY ATTENDANCE RECORDS (14 DAYS)
  // =========================================================================
  console.log('8. Seeding Daily Student Attendance Logs...');
  const attendanceDates = [
    '2026-08-11', '2026-08-12', '2026-08-13', '2026-08-14',
    '2026-08-17', '2026-08-18', '2026-08-19', '2026-08-20', '2026-08-21',
    '2026-08-24', '2026-08-25', '2026-08-26', '2026-08-27', '2026-08-28',
  ];

  const cohort = studentRecords.slice(0, 120);
  for (const dateStr of attendanceDates) {
    for (const stu of cohort) {
      const rand = Math.random();
      const status = rand > 0.12 ? 'present' : rand > 0.05 ? 'absent' : 'late';

      await db
        .insert(attendance)
        .values({
          studentId: stu.id,
          academicSessionId: currentSession.id,
          date: dateStr,
          status,
          recordedBy: teacherRecords[0].userId,
        })
        .onConflictDoNothing();
    }
  }

  // =========================================================================
  // 9. EXAMINATIONS, EXAM SUBJECTS & STUDENT MARKS
  // =========================================================================
  console.log('9. Seeding Half-Yearly Examinations & Score Cards...');
  let halfYearly = await db.query.exams.findFirst({
    where: eq(exams.name, 'Half-Yearly Examination 2026'),
  });

  if (!halfYearly) {
    const [inserted] = await db
      .insert(exams)
      .values({
        academicSessionId: currentSession.id,
        name: 'Half-Yearly Examination 2026',
        examType: 'half_yearly',
        startDate: '2026-09-15',
        endDate: '2026-09-28',
        isPublished: true,
      })
      .returning();
    halfYearly = inserted;
  }

  const highSchoolClasses = allDbClasses.filter((c) => c.numericGrade >= 9 && c.numericGrade <= 10);
  for (const cls of highSchoolClasses) {
    const classSubjs = allDbSubjects.filter((s) => s.classId === cls.id);
    for (const sub of classSubjs) {
      let exSub = await db.query.examSubjects.findFirst({
        where: eq(examSubjects.subjectId, sub.id),
      });

      if (!exSub) {
        const [inserted] = await db
          .insert(examSubjects)
          .values({
            examId: halfYearly.id,
            classId: cls.id,
            subjectId: sub.id,
            maxMarks: 100,
            passMarks: 33,
            examDate: '2026-09-16',
          })
          .returning();
        exSub = inserted;
      }

      const clsStudents = studentRecords.filter((s) => s.classId === cls.id).slice(0, 25);
      for (const stu of clsStudents) {
        const marksObt = getRandomInt(45, 95);
        await db
          .insert(studentMarks)
          .values({
            examSubjectId: exSub.id,
            studentId: stu.id,
            marksObtained: String(marksObt),
            grade: marksObt >= 75 ? 'A' : marksObt >= 60 ? 'B' : 'C',
            enteredBy: teacherRecords[0].userId,
          })
          .onConflictDoNothing();
      }
    }
  }

  // =========================================================================
  // 10. FEE CATEGORIES, STRUCTURES & STUDENT INVOICES
  // =========================================================================
  console.log('10. Seeding Fee Categories, Class Structures & 12-Month Student Records...');
  const catNames = [
    { name: 'Monthly Tuition Fee', desc: 'Authoritative Monthly Academic Tuition' },
    { name: 'Examination Fee', desc: 'Half-Yearly & Annual Examination Evaluation' },
    { name: 'Development & Library Fee', desc: 'School Infrastructure, Science Labs & Library' },
  ];

  const dbCats: any[] = [];
  for (const c of catNames) {
    let cat = await db.query.feeCategories.findFirst({
      where: eq(feeCategories.name, c.name),
    });
    if (!cat) {
      const [newCat] = await db
        .insert(feeCategories)
        .values({
          name: c.name,
          description: c.desc,
        })
        .returning();
      cat = newCat;
    }
    dbCats.push(cat);
  }

  const ACADEMIC_MONTHS_LIST = [
    'April', 'May', 'June', 'July', 'August', 'September',
    'October', 'November', 'December', 'January', 'February', 'March'
  ];

  for (const cls of allDbClasses) {
    const baseTuition = cls.numericGrade <= 5 ? '600.00' : cls.numericGrade <= 8 ? '850.00' : cls.numericGrade <= 10 ? '1100.00' : '1400.00';

    let struct = await db.query.feeStructures.findFirst({
      where: eq(feeStructures.classId, cls.id),
    });

    if (!struct) {
      const [newStruct] = await db
        .insert(feeStructures)
        .values({
          academicSessionId: currentSession.id,
          classId: cls.id,
          feeCategoryId: dbCats[0].id,
          amount: baseTuition,
          dueDate: '2026-09-10',
          frequency: 'monthly',
        })
        .returning();
      struct = newStruct;
    }

    const classStudents = studentRecords.filter((s) => s.classId === cls.id);
    for (let stuIdx = 0; stuIdx < classStudents.length; stuIdx++) {
      const stu = classStudents[stuIdx];

      for (let mIdx = 0; mIdx < ACADEMIC_MONTHS_LIST.length; mIdx++) {
        const monthName = ACADEMIC_MONTHS_LIST[mIdx];
        const monthDueDay = `2026-${String(((mIdx + 3) % 12) + 1).padStart(2, '0')}-10`;

        let status: 'due' | 'paid' = 'due';
        let amountPaid = '0.00';
        let receiptNumber: string | null = null;
        let paymentDate: string | null = null;

        if (mIdx <= 2) {
          // April, May, June are fully Paid
          status = 'paid';
          amountPaid = baseTuition;
          receiptNumber = `REC-2026-${String(cls.numericGrade).padStart(2, '0')}${String(stuIdx + 1).padStart(3, '0')}${mIdx + 1}`;
          paymentDate = monthDueDay;
        } else if (mIdx === 3 && stuIdx % 2 === 0) {
          // July is paid for 50% of students
          status = 'paid';
          amountPaid = baseTuition;
          receiptNumber = `REC-2026-${String(cls.numericGrade).padStart(2, '0')}${String(stuIdx + 1).padStart(3, '0')}4`;
          paymentDate = '2026-07-10';
        } else {
          // Remaining months are DUE
          status = 'due';
          amountPaid = '0.00';
        }

        const existingFee = await db.query.studentFees.findFirst({
          where: and(
            eq(studentFees.studentId, stu.id),
            eq(studentFees.month, monthName)
          ),
        });

        if (!existingFee) {
          const [sf] = await db
            .insert(studentFees)
            .values({
              studentId: stu.id,
              classId: cls.id,
              academicSessionId: currentSession.id,
              feeStructureId: struct.id,
              month: monthName,
              amountDue: baseTuition,
              amountPaid,
              status,
              dueDate: monthDueDay,
              paymentDate,
              paymentMode: status === 'paid' ? 'cash' : null,
              receiptNumber,
            })
            .returning();

          if (receiptNumber && status === 'paid') {
            await db
              .insert(feePayments)
              .values({
                studentFeeId: sf.id,
                receiptNumber,
                amountPaid: baseTuition,
                paymentDate: paymentDate || '2026-08-20',
                paymentMode: 'cash',
                remarks: `${monthName} Monthly Tuition Fee Confirmed by Administration`,
                receivedBy: adminUser.id,
              })
              .onConflictDoNothing();
          }
        }
      }
    }
  }

  // =========================================================================
  // 11. ADMISSIONS, NOTICES, CALENDAR & CIRCULARS
  // =========================================================================
  console.log('11. Seeding Demo Admission Inquiries & Institutional Notices...');
  const demoAdmissions = [
    { appNo: 'ADM-APP-2026-0101', fn: 'Karan', ln: 'Verma', cls: 'Class 9', pName: 'Sanjay Verma', phone: '9454123456', status: 'approved' },
    { appNo: 'ADM-APP-2026-0102', fn: 'Anushka', ln: 'Dubey', cls: 'Class 11', pName: 'Manoj Dubey', phone: '9889654321', status: 'pending' },
    { appNo: 'ADM-APP-2026-0103', fn: 'Priyanshu', ln: 'Singh', cls: 'Class 6', pName: 'Ramesh Singh', phone: '9794112233', status: 'approved' },
    { appNo: 'ADM-APP-2026-0104', fn: 'Shreya', ln: 'Pandey', cls: 'Class 1', pName: 'Alok Pandey', phone: '9935445566', status: 'pending' },
    { appNo: 'ADM-APP-2026-0105', fn: 'Rahul', ln: 'Chauhan', cls: 'Class 10', pName: 'Dharmendra Chauhan', phone: '9838778899', status: 'waitlisted' },
  ];

  for (const adm of demoAdmissions) {
    await db
      .insert(admissions)
      .values({
        applicationNumber: adm.appNo,
        studentFirstName: adm.fn,
        studentLastName: adm.ln,
        dateOfBirth: '2012-05-15',
        gender: 'male',
        applyingForClass: adm.cls,
        parentName: adm.pName,
        parentRelationship: 'Father',
        phone: adm.phone,
        email: `${adm.fn.toLowerCase()}@gmail.com`,
        addressLine1: 'Usasa, Ballia, UP',
        city: 'Ballia',
        state: 'Uttar Pradesh',
        pincode: '277124',
        status: adm.status as any,
      })
      .onConflictDoNothing();
  }

  const demoNotices = [
    {
      title: 'Commencement of Half-Yearly Examinations 2026',
      content: 'The Half-Yearly Examinations for Classes 1 to 12 are scheduled to commence from 15th September 2026. Detailed subject timetables and syllabus guidelines have been published on the student portal.',
      targetAudience: 'all',
      isImportant: true,
    },
    {
      title: 'Submission of Term 1 Internal Assessment Marks',
      content: 'All faculty members are requested to complete and submit internal assessment marks on the Teacher Portal by 10th September 2026.',
      targetAudience: 'teachers',
      isImportant: false,
    },
    {
      title: 'Quarter 2 Tuition Fee Clearance Notice',
      content: 'Parents and students are advised to clear Quarter 2 tuition dues before 10th September 2026 at the fee counter or through digital receipts.',
      targetAudience: 'students',
      isImportant: false,
    },
  ];

  for (const not of demoNotices) {
    await db
      .insert(notices)
      .values({
        title: not.title,
        content: not.content,
        targetAudience: not.targetAudience,
        isImportant: not.isImportant,
        publishDate: '2026-08-20',
        status: 'published',
        authorId: (await db.query.users.findFirst({ where: eq(users.role, 'admin') }))?.id,
      })
      .onConflictDoNothing();
  }

  // Academic Calendar Events & Holidays
  await db
    .insert(holidays)
    .values({
      academicSessionId: currentSession.id,
      name: 'Gandhi Jayanti',
      startDate: '2026-10-02',
      endDate: '2026-10-02',
      isRestricted: false,
    })
    .onConflictDoNothing();

  await db
    .insert(events)
    .values({
      title: 'Annual Inter-House Athletic Meet 2026',
      description: 'Track and field events for junior and senior students at the college sports grounds.',
      startDate: '2026-11-14',
      endDate: '2026-11-15',
      venue: 'Main College Sports Grounds, SDIC Usasa',
      isPublished: true,
    })
    .onConflictDoNothing();

  console.log('🎉 Comprehensive database seeding completed successfully!');
  console.log(`📊 Statistics Summary:
  - 1 System Administrator (ADMIN001 / admin@sdicusasa.edu.in)
  - 100 Teaching Faculty (EMP0001 to EMP0100)
  - 600 Enrolled Students (50 per Class across Classes 1–12)
  - 12 Core Academic Classes (Class 1 to Class 12)
  - ZERO Sections (pure class-based hierarchy)
  - ${allDbSubjects.length} Curriculum Subjects
  - ${teacherAllocCount} Teacher-Class Allocations (1, 2, 3+ classes)
  - 14 Days Attendance Records across classes
  - Mid-Term Examinations with student score cards
  - Fee structures, student dues & counter receipts
  - Demo admission applications and circulars
  `);
}

// Auto-run when executed via tsx / pnpm db:seed
seed()
  .then(async () => {
    await closeDatabasePool();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('❌ Seeding failed:', err);
    await closeDatabasePool();
    process.exit(1);
  });
