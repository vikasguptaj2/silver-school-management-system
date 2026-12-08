export interface AcademicPathwayItem {
  wing: string;
  classes: string;
  stage: string;
  age: string;
  description: string;
  image: string;
  boardLabel: string;
}

export interface FacilityItem {
  id: string;
  title: string;
  subtitle: string;
  category: string;
  description: string;
  image: string;
}

import { parseAcademicSession } from '@sdicusasa/shared';

function getFallbackAcademicSessionLabel(): string {
  const { startYear, endYear } = parseAcademicSession();
  return `${startYear}–${String(endYear).slice(-2)}`;
}

export interface CurriculumColumn {
  title: string;
  items: string[];
}

export interface CurriculumSection {
  id: string;
  stageBadge: string;
  badgeVariant?: 'default' | 'warning' | 'success' | 'info';
  title: string;
  ageBadge: string;
  description?: string;
  columns: CurriculumColumn[];
}

export const defaultCurriculumSections: CurriculumSection[] = [
  {
    id: 'primary',
    stageBadge: 'Foundational Wing',
    badgeVariant: 'default',
    title: 'Primary Wing (Classes I to V)',
    ageBadge: 'Ages 6 to 10 Years',
    columns: [
      {
        title: 'Core Subjects',
        items: [
          'Hindi Language & Writing',
          'English Language & Phonics',
          'Mathematics & Mental Arithmetic',
          'Environmental Studies (EVS)',
        ],
      },
      {
        title: 'Skill Development',
        items: [
          'Drawing, Art & Craft',
          'Patriotic Songs & Recitation',
          'Physical Training (PT) & Yoga',
          'Moral Education & Storytelling',
        ],
      },
      {
        title: 'Pedagogical Approach',
        items: [
          'Individual attention by class teachers',
          'Regular reading & handwriting practice',
          'Activity-based joyful learning',
          'Monthly assessment & parent reviews',
        ],
      },
    ],
  },
  {
    id: 'middle',
    stageBadge: 'Preparatory Stage',
    badgeVariant: 'warning',
    title: 'Middle School (Classes VI to VIII)',
    ageBadge: 'Ages 11 to 13 Years',
    columns: [
      {
        title: 'Core Subjects',
        items: [
          'Mathematics (Algebra, Geometry, Arithmetic)',
          'General Science (Physics, Chemistry, Biology)',
          'Social Science (History, Geography, Civics)',
          'Hindi, English & Sanskrit',
        ],
      },
      {
        title: 'Practical & Co-Curricular',
        items: [
          'Introductory Science Lab Experiments',
          'Computer Literacy & Applications',
          'Inter-House Sports Tournaments',
          'Debate, Essay & Quiz Competitions',
        ],
      },
      {
        title: 'Learning Goals',
        items: [
          'Transition to subject-specialist teachers',
          'Strong grounding for High School Board',
          'Self-study habits & discipline',
          'Periodic unit tests & term examinations',
        ],
      },
    ],
  },
  {
    id: 'secondary',
    stageBadge: 'Secondary Stage',
    badgeVariant: 'success',
    title: 'Secondary Wing (Classes IX & X) — U.P. Board High School',
    ageBadge: 'U.P. Board Examination',
    columns: [
      {
        title: 'High School Subjects',
        items: [
          'Hindi (General / Special)',
          'English',
          'Mathematics',
          'Science (Physics, Chemistry, Biology)',
          'Social Science',
          'Sanskrit / Computer / Drawing',
        ],
      },
      {
        title: 'Lab & Practicals',
        items: [
          'Dedicated Science laboratory sessions',
          'Practical project files & viva prep',
          'Previous 10 years question paper series',
          'State board mock pre-board exams',
        ],
      },
      {
        title: 'Student Support',
        items: [
          'Special remedial classes for weak topics',
          'Strict attendance & exam discipline',
          'Career counseling for 10+2 stream selection',
          'Regular parent-teacher meetings',
        ],
      },
    ],
  },
  {
    id: 'senior-secondary',
    stageBadge: 'Higher Secondary Stage',
    badgeVariant: 'info',
    title: 'Senior Secondary Wing (Classes XI & XII) — U.P. Board Intermediate',
    ageBadge: 'U.P. Board Intermediate',
    description:
      'Intermediate education at Samudri Devi Inter College provides comprehensive academic rigor, laboratory immersion, and focused guidance to prepare students for State Board Examinations as well as competitive entrance tests.',
    columns: [
      {
        title: 'Science Stream (PCM / PCB)',
        items: [
          'Physics (Theory & Practicals)',
          'Chemistry (Theory & Practicals)',
          'Mathematics / Biology',
          'General Hindi',
          'English',
        ],
      },
      {
        title: 'Arts / Humanities',
        items: [
          'History',
          'Geography / Economics',
          'Political Science / Civics',
          'General Hindi / Literature',
          'English',
        ],
      },
      {
        title: 'Commerce Stream',
        items: [
          'Accountancy',
          'Business Studies / Commerce',
          'Economics',
          'General Hindi',
          'English',
        ],
      },
    ],
  },
];

export const defaultSiteConfig = {
  name: 'Samudri Devi Inter College, Usasa, Ballia',
  shortName: 'SDIC USASA',
  logo: '/logo/samudri_logo.png',
  hindiName: 'समुद्री देवी इन्टर कॉलेज',
  hindiSub: 'उसासा, सिकन्दरपुर रोड, बलिया (उ.प्र.)',
  schoolCode: '821571',
  establishedYear: '2016',
  founderName: 'Dinanath Yadav',
  principalName: 'Vidyabhusan Singh Yadav',
  affiliation: 'Affiliated to U.P. Board (Uttar Pradesh Madhyamik Shiksha Parishad)',
  boardName: 'U.P. Board',
  tagline: 'Building Character. Inspiring Excellence. Shaping Tomorrow.',
  description:
    'Samudri Devi Inter College, Usasa, Ballia is committed to holistic development through quality education, discipline, and moral values, preparing every student for a successful and meaningful life from Class 1 to Class 12.',
  address: 'Usasa, Sikandarpur Road, District Ballia, Uttar Pradesh – 277124',
  addressShort: 'Usasa, Sikandarpur Road, Ballia, UP - 277124',
  phone: '9889582542',
  altPhone: '9454945840',
  phones: ['9889582542', '9454945840'],
  email: 'info@sdicusasa.in',
  admissionsEmail: 'admissions@sdicusasa.in',
  website: 'sdicusasa.in',
  timings: 'Mon – Sat: 7:30 AM – 2:30 PM',
  academicSession: getFallbackAcademicSessionLabel(),

  // Key Institutional Stats
  stats: [
    { label: 'Established', value: '2016', sub: 'Dedicated Service' },
    { label: 'Board', value: 'U.P. Board', sub: 'Govt. Recognized' },
    { label: 'Students', value: '2500+', sub: 'Enrolled & Alumni' },
    { label: 'Experienced Faculty', value: '15+', sub: 'Qualified Educators' },
  ],

  // Header Nav Links
  navLinks: [
    { label: 'Home', href: '/' },
    { label: 'About Us', href: '/about' },
    { label: 'Academics', href: '/academics' },
    { label: 'Campus', href: '/campus' },
    { label: 'Admission', href: '/admission' },
    { label: 'Notices', href: '/notices' },
    { label: 'Gallery', href: '/gallery' },
    { label: 'Contact', href: '/contact' },
  ],

  // Academic Wings (Classes 1–12)
  academicPathways: [
    {
      wing: 'Primary Wing',
      classes: 'Classes I to V',
      stage: 'Foundational',
      age: 'Age: 6 – 10 yrs',
      description: 'Building strong foundations in literacy, numeracy, creativity, moral values, and social development.',
      image: '/images/primary.png',
      boardLabel: 'Foundational Stage',
    },
    {
      wing: 'Middle School',
      classes: 'Classes VI to VIII',
      stage: 'Preparatory',
      age: 'Age: 11 – 13 yrs',
      description: 'Exploring concepts, developing scientific curiosity, life skills, and discovering individual student strengths.',
      image: '/images/middle.png',
      boardLabel: 'Preparatory Stage',
    },
    {
      wing: 'Secondary Wing',
      classes: 'Classes IX & X',
      stage: 'High School',
      age: 'Age: 14 – 15 yrs',
      description: 'Strengthening academic depth, analytical thinking, and confidence for High School U.P. Board examination excellence.',
      image: '/images/secondary.png',
      boardLabel: 'U.P. Board High School',
    },
    {
      wing: 'Senior Secondary',
      classes: 'Classes XI & XII',
      stage: 'Intermediate',
      age: 'Age: 16 – 18 yrs',
      description: 'Focused academic preparation in Science (PCM/PCB), Arts / Humanities, and Commerce with personalized mentorship.',
      image: '/images/higher-secondary.png',
      boardLabel: 'U.P. Board Intermediate',
    },
  ] as AcademicPathwayItem[],

  // Campus Showcase Facilities
  facilities: [
    {
      id: 'science-lab',
      title: 'Science Laboratories',
      subtitle: 'Physics, Chemistry & Biology',
      category: 'Academic Labs',
      description: 'Modern, well-equipped laboratory apparatus enabling practical experimentation, observation, and scientific inquiry.',
      image: '/images/lab.png',
    },
    {
      id: 'library',
      title: 'Library & Learning Center',
      subtitle: 'Knowledge & Reference Books',
      category: 'Resource Hub',
      description: 'Comprehensive collection of textbooks, reference guides, periodicals, Hindi & English literature, and quiet reading halls.',
      image: '/images/library.png',
    },
    {
      id: 'sports',
      title: 'Sports & Physical Education',
      subtitle: 'Playgrounds & Athletic Track',
      category: 'Physical Well-being',
      description: 'Spacious sports fields supporting volleyball, badminton, kho-kho, cricket, athletics, and annual sports tournaments.',
      image: '/images/sports.png',
    },
    {
      id: 'arts',
      title: 'Arts & Cultural Activities',
      subtitle: 'Music, Drama & Competitions',
      category: 'Creativity & Heritage',
      description: 'Encouraging student expression through patriotic programs, folk art, speech competitions, debate, and cultural festivals.',
      image: '/images/arts.png',
    },
  ] as FacilityItem[],

  // Trust Pillars
  trustPoints: [
    {
      title: 'Quality U.P. Board Education',
      description: 'Experienced teachers and student-centered curriculum adhering to U.P. Madhyamik Shiksha Parishad standards.',
    },
    {
      title: 'Holistic Development',
      description: 'Balanced focus on scholastic achievement, sports, leadership, moral values, and public speaking.',
    },
    {
      title: 'Discipline & Cultural Values',
      description: 'Instilling Indian cultural heritage, mutual respect, punctuality, and high ethical standards.',
    },
    {
      title: 'Modern Facilities',
      description: 'Well-maintained science laboratories, library, playground, and audio-visual classrooms.',
    },
    {
      title: 'Safe & Secure Campus',
      description: 'CCTV surveillance, clean drinking water, dedicated female faculty support, and secure campus perimeter.',
    },
    {
      title: 'Community & Culture',
      description: 'Celebrating festivals, rural development awareness, and empowering rural youth with modern knowledge.',
    },
  ],

  // Replaceable Institutional Photography Assets
  images: {
    heroCampus: '/images/college_image.png',
    buildingGate: '',
    studentsGroup: '',
    founder: '/images/founder.png',
    principal: '/images/principle.png',
    assembly: '',
    classroom: '',

    // Our Academic Pathways (Classes 1 to 12)
    primaryWing: '/images/primary.png',
    middleSchool: '/images/middle.png',
    secondaryWing: '/images/secondary.png',
    seniorSecondary: '/images/higher-secondary.png',

    // A Nurturing Environment for Every Child (Campus Facilities)
    scienceLab: '/images/lab.png',
    library: '/images/library.png',
    sports: '/images/sports.png',
    arts: '/images/arts.png',
  },

  // Academic Curriculum Structure (Editable by Admin)
  curriculum: defaultCurriculumSections,
};

export const siteConfig = defaultSiteConfig;


