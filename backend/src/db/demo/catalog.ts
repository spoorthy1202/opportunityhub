import { SeededRng, deterministicUuid } from './prng';
import { RolePreferenceMode } from '../../services/jobs';
import { Status } from '../../services/applications';
import { CgpaRequestStatus } from '../../services/cgpaRequests';
import { evaluateEligibility } from '../../services/eligibility';

export interface DemoCompany {
  id: string;
  name: string;
  industry: string;
}

export interface DemoRecruiter {
  id: string;
  name: string;
  email: string;
  companyId: string;
  companyName: string;
}

export interface DemoStudent {
  id: string;
  name: string;
  email: string;
  registrationNumber: string;
  branch: string;
  graduationYear: number;
  /** Final verified CGPA stored in student_profiles after all approved requests. */
  verifiedCgpa: number;
  /** Initial CGPA before any approved CGPA change requests (for accurate history). */
  initialCgpa: number;
  backlogs: number;
  resumeKey: string | null;
  activityTier: 'high' | 'moderate' | 'selective' | 'inactive';
}

export interface DemoJobProfile {
  id: string;
  title: string;
  compensation: string | null;
  description: string;
  sortOrder: number;
}

export interface DemoJobRound {
  id: string;
  name: string;
  scheduledAtOffsetDays: number | null;
  details: string;
  sortOrder: number;
}

export interface DemoDrive {
  id: string;
  companyId: string;
  companyName: string;
  createdByRecruiterId: string;
  title: string;
  description: string;
  type: 'placement' | 'internship';
  minCgpa: number;
  maxBacklogs: number;
  allowedBranches: string[];
  createdAtOffsetDays: number;
  deadlineOffsetDays: number;
  isOpen: boolean;
  preferenceMode: RolePreferenceMode;
  jdKey: string | null;
  popularity: 'high' | 'medium' | 'niche' | 'new';
  profiles: DemoJobProfile[];
  rounds: DemoJobRound[];
}

export interface DemoApplicationEvent {
  fromStatus: Status | null;
  toStatus: Status;
  actorId: string;
  isOverride: boolean;
  note: string;
  atOffsetHours: number;
}

export interface DemoApplication {
  id: string;
  jobId: string;
  studentId: string;
  status: Status;
  resumeKey: string | null;
  cgpaSnapshot: number;
  firstPreferenceProfileId: string | null;
  firstPreferenceTitleSnapshot: string | null;
  secondPreferenceProfileId: string | null;
  secondPreferenceTitleSnapshot: string | null;
  createdAtOffsetHours: number;
  updatedAtOffsetHours: number;
  events: DemoApplicationEvent[];
}

export interface DemoCgpaRequest {
  id: string;
  studentId: string;
  previousCgpa: number;
  requestedCgpa: number;
  reason: string;
  documentKey: string | null;
  status: CgpaRequestStatus;
  reviewedById: string | null;
  reviewNote: string | null;
  createdAtOffsetDays: number;
  reviewedAtOffsetDays: number | null;
}

export interface DemoDataset {
  admin: { id: string; name: string; email: string };
  companies: DemoCompany[];
  recruiters: DemoRecruiter[];
  students: DemoStudent[];
  drives: DemoDrive[];
  applications: DemoApplication[];
  cgpaRequests: DemoCgpaRequest[];
}

const COMPANIES_SPEC: Array<{
  name: string;
  domain: string;
  industry: string;
  recruiters: Array<{ name: string; handle: string; email?: string }>;
}> = [
  {
    name: 'Kaveri Cloud Systems',
    domain: 'kaveri-demo.example',
    industry: 'Cloud Infrastructure',
    recruiters: [
      { name: 'Rita Recruiter', handle: 'recruiter', email: 'recruiter@oh.dev' },
      { name: 'Ananya Menon', handle: 'ananya.menon' },
    ],
  },
  {
    name: 'Aranya Semiconductor',
    domain: 'aranya-demo.example',
    industry: 'Semiconductor & Embedded',
    recruiters: [
      { name: 'Vikram Kulkarni', handle: 'vikram.kulkarni' },
      { name: 'Shruti Deshmukh', handle: 'shruti.deshmukh' },
    ],
  },
  {
    name: 'Narmada FinTech Labs',
    domain: 'narmada-demo.example',
    industry: 'FinTech',
    recruiters: [
      { name: 'Siddharth Bansal', handle: 'siddharth.bansal' },
      { name: 'Neha Agarwal', handle: 'neha.agarwal' },
    ],
  },
  {
    name: 'Vindhya AI Analytics',
    domain: 'vindhya-demo.example',
    industry: 'AI & Data Analytics',
    recruiters: [
      { name: 'Pranav Joshi', handle: 'pranav.joshi' },
      { name: 'Kavya Subramanian', handle: 'kavya.subramanian' },
    ],
  },
  {
    name: 'Satpura Cyber Defense',
    domain: 'satpura-demo.example',
    industry: 'Cybersecurity',
    recruiters: [
      { name: 'Arjun Malhotra', handle: 'arjun.malhotra' },
      { name: 'Pooja Bhatia', handle: 'pooja.bhatia' },
    ],
  },
  {
    name: 'Godavari Systems Consulting',
    domain: 'godavari-demo.example',
    industry: 'Technology Consulting',
    recruiters: [
      { name: 'Deepak Nair', handle: 'deepak.nair' },
      { name: 'Ritu Chatterjee', handle: 'ritu.chatterjee' },
    ],
  },
  {
    name: 'Sahyadri Motion & Robotics',
    domain: 'sahyadri-demo.example',
    industry: 'Industrial Automation',
    recruiters: [
      { name: 'Manish Kulkarni', handle: 'manish.kulkarni' },
      { name: 'Swati Iyer', handle: 'swati.iyer' },
    ],
  },
  {
    name: 'Deccan Enterprise Platforms',
    domain: 'deccan-demo.example',
    industry: 'Enterprise Software & SaaS',
    recruiters: [
      { name: 'Harshvardhan Rao', handle: 'harsh.rao' },
      { name: 'Meenakshi Pillai', handle: 'meenakshi.pillai' },
    ],
  },
  {
    name: 'Coromandel Telecom Networks',
    domain: 'coromandel-demo.example',
    industry: 'Telecommunications',
    recruiters: [{ name: 'Suresh Venkataraman', handle: 'suresh.v' }],
  },
  {
    name: 'Malabar Embedded Solutions',
    domain: 'malabar-demo.example',
    industry: 'Embedded Systems',
    recruiters: [{ name: 'Gautam Menon', handle: 'gautam.menon' }],
  },
  {
    name: 'Nilgiri Data Engineering',
    domain: 'nilgiri-demo.example',
    industry: 'Data Engineering',
    recruiters: [{ name: 'Nandini Rao', handle: 'nandini.rao' }],
  },
  {
    name: 'Konkan Cloud Infrastructure',
    domain: 'konkan-demo.example',
    industry: 'Cloud Infrastructure',
    recruiters: [{ name: 'Abhishek Gokhale', handle: 'abhishek.gokhale' }],
  },
  {
    name: 'Chola Payments Technologies',
    domain: 'chola-demo.example',
    industry: 'FinTech & Payments',
    recruiters: [{ name: 'Lakshmi Narayanan', handle: 'lakshmi.n' }],
  },
  {
    name: 'Indus Core Software',
    domain: 'indus-demo.example',
    industry: 'Software Engineering',
    recruiters: [{ name: 'Rajat Verma', handle: 'rajat.verma' }],
  },
  {
    name: 'Tapti Industrial Automation',
    domain: 'tapti-demo.example',
    industry: 'Industrial Automation',
    recruiters: [{ name: 'Pallavi Deshpande', handle: 'pallavi.d' }],
  },
  {
    name: 'Mahanadi Silicon Design',
    domain: 'mahanadi-demo.example',
    industry: 'Semiconductor Design',
    recruiters: [{ name: 'Subodh Patnaik', handle: 'subodh.patnaik' }],
  },
  {
    name: 'Tungabhadra Security Labs',
    domain: 'tungabhadra-demo.example',
    industry: 'Cybersecurity',
    recruiters: [{ name: 'Aishwarya Hegde', handle: 'aishwarya.hegde' }],
  },
  {
    name: 'Brahmaputra Quant Systems',
    domain: 'brahmaputra-demo.example',
    industry: 'Quantitative Analytics',
    recruiters: [{ name: 'Saurabh Dutta', handle: 'saurabh.dutta' }],
  },
  {
    name: 'Cauvery Mobility Tech',
    domain: 'cauvery-demo.example',
    industry: 'Automotive Software',
    recruiters: [{ name: 'Bhavna Sundaram', handle: 'bhavna.s' }],
  },
  {
    name: 'Palar SaaS Technologies',
    domain: 'palar-demo.example',
    industry: 'SaaS Engineering',
    recruiters: [{ name: 'Karan Kapoor', handle: 'karan.kapoor' }],
  },
];

const FIRST_NAMES = [
  'Aarav', 'Aditi', 'Advait', 'Akash', 'Akshata', 'Amogh', 'Ananya', 'Aniket', 'Anirudh', 'Anjali',
  'Ankush', 'Anushka', 'Arjun', 'Arnav', 'Aryan', 'Asha', 'Ashwin', 'Atharva', 'Avni', 'Ayush',
  'Bhavya', 'Chaitanya', 'Charvi', 'Chirag', 'Darshan', 'Deepika', 'Devansh', 'Dhruv', 'Diya', 'Esha',
  'Gaurav', 'Gayatri', 'Harsh', 'Harshita', 'Himanshu', 'Hrishikesh', 'Isha', 'Ishaan', 'Janvi', 'Kalyani',
  'Karan', 'Kartik', 'Kavya', 'Keshav', 'Kriti', 'Kunal', 'Lavanya', 'Madhav', 'Mahima', 'Manan',
  'Mansi', 'Mayank', 'Mihir', 'Mitali', 'Mohit', 'Naman', 'Nandini', 'Navya', 'Neel', 'Niharika',
  'Nikhil', 'Nikita', 'Nisha', 'Nitin', 'Omkar', 'Pallavi', 'Parth', 'Piyush', 'Prachi', 'Pranav',
  'Prashant', 'Prateek', 'Priya', 'Priyansh', 'Rachit', 'Radhika', 'Raghav', 'Rahul', 'Rajeev', 'Rakshita',
  'Rhea', 'Rishabh', 'Ritika', 'Rohan', 'Roshni', 'Rudra', 'Sagar', 'Sahil', 'Sakshi', 'Samarth',
  'Sana', 'Sandeep', 'Sanjana', 'Sanket', 'Sanvi', 'Sarthak', 'Shreya', 'Shreyas', 'Shubham', 'Siddharth',
  'Simran', 'Sneha', 'Soham', 'Srishti', 'Suhani', 'Sumanth', 'Tanmay', 'Tanvi', 'Tarun', 'Tejas',
  'Trisha', 'Uday', 'Utkarsh', 'Vaibhav', 'Vaishnavi', 'Varun', 'Vedant', 'Vidya', 'Vignesh', 'Vikram',
  'Vinayak', 'Vishal', 'Vrinda', 'Yash', 'Yashaswini', 'Zoya',
];

const LAST_NAMES = [
  'Sharma', 'Nair', 'Reddy', 'Krishnan', 'Patel', 'Kulkarni', 'Iyer', 'Verma', 'Gupta', 'Mehta',
  'Joshi', 'Deshmukh', 'Menon', 'Rao', 'Bansal', 'Agarwal', 'Subramanian', 'Malhotra', 'Bhatia', 'Chatterjee',
  'Pillai', 'Deshpande', 'Gokhale', 'Narayanan', 'Hegde', 'Dutta', 'Sundaram', 'Kapoor', 'Singh', 'Jain',
  'Bhatt', 'Choudhary', 'Mishra', 'Tiwari', 'Srivastava', 'Saxena', 'Banerjee', 'Mukherjee', 'Ghosh', 'Bose',
  'Das', 'Sen', 'Kaur', 'Gill', 'Saini', 'Thakur', 'Chauhan', 'Rathore', 'Shetty', 'Kamath',
  'Pai', 'Bhat', 'Prabhu', 'Shenoy', 'Kamat', 'Naik', 'Sawant', 'Patil', 'Jadhav', 'Shinde',
  'Pawar', 'More', 'Kadam', 'Gowda', 'Murthy', 'Srinivasan', 'Venkatesh', 'Ranganathan', 'Raghavan', 'Sundar',
  'Chandra', 'Prakash', 'Kumar', 'Prasad', 'Sinha', 'Jha', 'Pandey', 'Dubey', 'Trivedi', 'Shukla',
];

interface DriveTemplate {
  companyIdx: number;
  recruiterOffset?: number;
  title: string;
  description: string;
  type: 'placement' | 'internship';
  minCgpa: number;
  maxBacklogs: number;
  allowedBranches: string[];
  createdDaysAgo: number;
  deadlineOffsetDays: number; // positive = upcoming, negative = expired
  isOpen: boolean;
  preferenceMode: RolePreferenceMode;
  hasJd: boolean;
  popularity: 'high' | 'medium' | 'niche' | 'new';
  profiles: Array<{ title: string; compensation: string | null; description: string }>;
  rounds: Array<{ name: string; offsetDays: number | null; details: string }>;
}

const DRIVES_SPEC: DriveTemplate[] = [
  // ---- 25 Full-Time Placement Drives ----
  {
    companyIdx: 0,
    title: 'Campus Engineering Drive 2026',
    description: 'Core software and cloud infrastructure hiring across distributed backend, web platform, and SRE tracks.',
    type: 'placement',
    minCgpa: 7.5,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'IT', 'ISE', 'DS'],
    createdDaysAgo: 28,
    deadlineOffsetDays: 14,
    isOpen: true,
    preferenceMode: 'ranked_two',
    hasJd: true,
    popularity: 'high',
    profiles: [
      { title: 'Software Development Engineer', compensation: '16 - 18 LPA', description: 'Distributed microservices, API design, and storage systems.' },
      { title: 'Cloud Infrastructure Engineer', compensation: '15 LPA', description: 'Kubernetes orchestration, observability, and automation.' },
      { title: 'Frontend Developer', compensation: '14 LPA', description: 'TypeScript web consoles and performance optimization.' },
    ],
    rounds: [
      { name: 'Online Coding Assessment', offsetDays: 17, details: '90-minute DSA & debugging test (online proctored)' },
      { name: 'Technical Interview I', offsetDays: 21, details: 'Algorithms, systems design, and project deep dive' },
      { name: 'Technical Interview II', offsetDays: 24, details: 'Architecture review with engineering leads' },
      { name: 'HR & Managerial Interview', offsetDays: null, details: 'Schedule announced for shortlisted finalists' },
    ],
  },
  {
    companyIdx: 0,
    recruiterOffset: 1,
    title: 'DevOps & Site Reliability Track',
    description: 'Dedicated hiring track for CI/CD reliability, cloud security posture, and deployment automation.',
    type: 'placement',
    minCgpa: 7.0,
    maxBacklogs: 1,
    allowedBranches: ['CSE', 'IT', 'ISE', 'ECE'],
    createdDaysAgo: 18,
    deadlineOffsetDays: 19,
    isOpen: true,
    preferenceMode: 'none',
    hasJd: true,
    popularity: 'medium',
    profiles: [
      { title: 'DevOps Engineer', compensation: '13.5 LPA', description: 'Terraform pipelines, Linux diagnostics, and release reliability.' },
    ],
    rounds: [
      { name: 'Online Assessment', offsetDays: 22, details: 'Linux, scripting, and networking fundamentals' },
      { name: 'Technical Interview', offsetDays: 26, details: 'Hands-on troubleshooting scenario' },
      { name: 'HR Interview', offsetDays: 28, details: 'Campus placement panel' },
    ],
  },
  {
    companyIdx: 1,
    title: 'Silicon & Embedded Systems Drive',
    description: 'Hardware-software co-design roles covering RTL verification, firmware bring-up, and SoC validation.',
    type: 'placement',
    minCgpa: 7.5,
    maxBacklogs: 0,
    allowedBranches: ['ECE', 'EEE', 'CPS', 'CSE'],
    createdDaysAgo: 32,
    deadlineOffsetDays: 11,
    isOpen: true,
    preferenceMode: 'ranked_two',
    hasJd: true,
    popularity: 'medium',
    profiles: [
      { title: 'Embedded Systems Engineer', compensation: '14 - 16 LPA', description: 'Bare-metal C/C++, RTOS drivers, and board bring-up.' },
      { title: 'Semiconductor Design Engineer', compensation: '16.5 LPA', description: 'SystemVerilog RTL design, synthesis, and timing closure.' },
      { title: 'Firmware Engineer', compensation: '13.5 LPA', description: 'Bootloader security and peripheral protocol stacks.' },
    ],
    rounds: [
      { name: 'Aptitude & Core Electronics Test', offsetDays: 14, details: 'Digital logic, C pointers, and computer architecture' },
      { name: 'Technical Panel Interview', offsetDays: 18, details: 'Hardware/firmware debugging walkthrough' },
      { name: 'Managerial & HR Round', offsetDays: null, details: 'Announced after technical round' },
    ],
  },
  {
    companyIdx: 2,
    title: 'FinTech Platform & Payments Drive',
    description: 'High-throughput transaction processing, ledger engineering, and real-time risk systems.',
    type: 'placement',
    minCgpa: 8.0,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'IT', 'ISE', 'DS'],
    createdDaysAgo: 24,
    deadlineOffsetDays: 9,
    isOpen: true,
    preferenceMode: 'ranked_two',
    hasJd: true,
    popularity: 'high',
    profiles: [
      { title: 'Backend Developer', compensation: '18 - 22 LPA', description: 'Payment ledger APIs, idempotency, and PostgreSQL tuning.' },
      { title: 'Full Stack Developer', compensation: '17 LPA', description: 'Merchant portal workflows and checkout SDKs.' },
    ],
    rounds: [
      { name: 'Coding Assessment', offsetDays: 12, details: '3 algorithmic problems + SQL query challenge' },
      { name: 'System Design & Technical Round', offsetDays: 16, details: 'Concurrency, transactions, and API design' },
      { name: 'Hiring Manager Interview', offsetDays: 19, details: 'Product engineering fit and career goals' },
    ],
  },
  {
    companyIdx: 3,
    title: 'Applied AI & Data Science Cohort',
    description: 'Production machine learning, analytics engineering, and enterprise forecasting models.',
    type: 'placement',
    minCgpa: 7.8,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'DS', 'IT', 'ISE', 'ECE'],
    createdDaysAgo: 26,
    deadlineOffsetDays: 16,
    isOpen: true,
    preferenceMode: 'single',
    hasJd: true,
    popularity: 'high',
    profiles: [
      { title: 'Machine Learning Engineer', compensation: '15 - 19 LPA', description: 'Model training pipelines, inference optimization, and evaluation.' },
      { title: 'Data Scientist', compensation: '14 - 17 LPA', description: 'Statistical modeling, experimentation, and causal analysis.' },
      { title: 'Data Analyst', compensation: '10.5 LPA', description: 'SQL analytics, executive dashboards, and metric governance.' },
    ],
    rounds: [
      { name: 'Online ML & Python Assessment', offsetDays: 19, details: 'Probability, Python, SQL, and ML fundamentals' },
      { name: 'Case Study & Technical Interview', offsetDays: 23, details: 'End-to-end modeling critique' },
      { name: 'HR Discussion', offsetDays: null, details: 'TBA' },
    ],
  },
  {
    companyIdx: 4,
    title: 'Cybersecurity Engineering Drive',
    description: 'Application security, threat detection telemetry, and cloud vulnerability assessment.',
    type: 'placement',
    minCgpa: 7.2,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'IT', 'ISE', 'ECE', 'CPS'],
    createdDaysAgo: 20,
    deadlineOffsetDays: 18,
    isOpen: true,
    preferenceMode: 'single',
    hasJd: true,
    popularity: 'medium',
    profiles: [
      { title: 'Cybersecurity Analyst', compensation: '11 - 13 LPA', description: 'SOC triage, SIEM rule authoring, and incident response.' },
      { title: 'Security Software Engineer', compensation: '14 LPA', description: 'Static analysis tooling and IAM policy verification.' },
    ],
    rounds: [
      { name: 'Security & Networking Quiz', offsetDays: 21, details: 'OWASP Top 10, TCP/IP, and Linux security' },
      { name: 'Technical Interview', offsetDays: 25, details: 'Threat modeling & vulnerability walkthrough' },
      { name: 'HR Interview', offsetDays: 27, details: 'Final panel' },
    ],
  },
  {
    companyIdx: 5,
    title: 'Technology Consulting Graduate Intake',
    description: 'Client-facing software delivery, business analytics, and digital transformation engagements.',
    type: 'placement',
    minCgpa: 6.5,
    maxBacklogs: 1,
    allowedBranches: [],
    createdDaysAgo: 35,
    deadlineOffsetDays: 12,
    isOpen: true,
    preferenceMode: 'ranked_two',
    hasJd: true,
    popularity: 'high',
    profiles: [
      { title: 'Business Analyst', compensation: '8.5 - 10 LPA', description: 'Requirements analysis, SQL reporting, and stakeholder workshops.' },
      { title: 'Product Analyst', compensation: '9.5 LPA', description: 'Funnel diagnostics, A/B testing, and roadmap metrics.' },
      { title: 'Associate Technology Consultant', compensation: '9 LPA', description: 'Enterprise cloud migration and integration engineering.' },
    ],
    rounds: [
      { name: 'Aptitude & Case Reasoning Test', offsetDays: 15, details: 'Quantitative reasoning and business interpretation' },
      { name: 'Group Discussion', offsetDays: 18, details: 'Structured 8-candidate case discussion' },
      { name: 'Technical & Behavioral Interview', offsetDays: 21, details: 'Case presentation and project review' },
    ],
  },
  {
    companyIdx: 6,
    title: 'Robotics & Industrial Automation Drive',
    description: 'Mechatronics, embedded control loops, and factory telemetry engineering roles.',
    type: 'placement',
    minCgpa: 7.0,
    maxBacklogs: 1,
    allowedBranches: ['ME', 'EEE', 'ECE', 'CPS'],
    createdDaysAgo: 29,
    deadlineOffsetDays: 15,
    isOpen: true,
    preferenceMode: 'single',
    hasJd: true,
    popularity: 'niche',
    profiles: [
      { title: 'Industrial Automation Engineer', compensation: '9.5 - 11.5 LPA', description: 'PLC programming, SCADA telemetry, and actuator diagnostics.' },
      { title: 'IoT Engineer', compensation: '10.5 LPA', description: 'Edge gateways, MQTT brokers, and sensor fusion.' },
    ],
    rounds: [
      { name: 'Domain Aptitude Test', offsetDays: 18, details: 'Control systems, instrumentation, and mechanics' },
      { name: 'Technical Panel', offsetDays: 22, details: 'Hardware prototyping and lab project review' },
      { name: 'HR Round', offsetDays: null, details: 'Schedule TBA' },
    ],
  },
  {
    companyIdx: 7,
    title: 'Enterprise SaaS Full-Time Hiring',
    description: 'Multi-tenant enterprise workflow suites, QA automation, and full-stack product teams.',
    type: 'placement',
    minCgpa: 7.0,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'IT', 'ISE', 'ECE', 'DS'],
    createdDaysAgo: 40,
    deadlineOffsetDays: -4,
    isOpen: false,
    preferenceMode: 'ranked_two',
    hasJd: true,
    popularity: 'high',
    profiles: [
      { title: 'Full Stack Developer', compensation: '12 - 14 LPA', description: 'React, Node.js, and relational data modeling.' },
      { title: 'QA Automation Engineer', compensation: '9.5 LPA', description: 'Playwright E2E harnesses, API contract checks, and CI gates.' },
    ],
    rounds: [
      { name: 'Online Coding Test', offsetDays: -2, details: 'Completed — 75-minute programming round' },
      { name: 'Technical Interview', offsetDays: 2, details: 'Completed/ongoing evaluation' },
      { name: 'HR Interview', offsetDays: 5, details: 'Final offers rollout' },
    ],
  },
  {
    companyIdx: 8,
    title: 'Core Telecom & 5G Network Engineering',
    description: 'Packet core routing, RF telemetry analytics, and high-availability network software.',
    type: 'placement',
    minCgpa: 6.5,
    maxBacklogs: 1,
    allowedBranches: ['ECE', 'EEE', 'CSE', 'IT', 'CPS'],
    createdDaysAgo: 25,
    deadlineOffsetDays: 20,
    isOpen: true,
    preferenceMode: 'none',
    hasJd: true,
    popularity: 'niche',
    profiles: [
      { title: 'Network Engineer', compensation: '9 - 11 LPA', description: 'Routing protocols, network telemetry, and packet inspection.' },
    ],
    rounds: [
      { name: 'Networking & Aptitude Test', offsetDays: 23, details: 'Computer networks, TCP/IP, and C basics' },
      { name: 'Technical Interview', offsetDays: 27, details: 'Protocol debugging and systems fundamentals' },
    ],
  },
  {
    companyIdx: 9,
    title: 'Automotive & Medical Embedded Firmware',
    description: 'Safety-critical firmware development for automotive ECUs and portable diagnostic devices.',
    type: 'placement',
    minCgpa: 7.2,
    maxBacklogs: 0,
    allowedBranches: ['ECE', 'EEE', 'CPS'],
    createdDaysAgo: 45,
    deadlineOffsetDays: -10,
    isOpen: false,
    preferenceMode: 'none',
    hasJd: true,
    popularity: 'niche',
    profiles: [
      { title: 'Firmware Engineer', compensation: '11.5 LPA', description: 'MISRA-C firmware, CAN bus diagnostics, and HIL testing.' },
    ],
    rounds: [
      { name: 'Embedded C Assessment', offsetDays: -8, details: 'Completed' },
      { name: 'Technical Interview', offsetDays: -4, details: 'Completed' },
      { name: 'HR Round', offsetDays: -2, details: 'Completed' },
    ],
  },
  {
    companyIdx: 10,
    title: 'Data Platform & Analytics Engineering',
    description: 'Modern lakehouse ETL pipelines, streaming ingestion, and BI data modeling.',
    type: 'placement',
    minCgpa: 7.4,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'IT', 'ISE', 'DS'],
    createdDaysAgo: 21,
    deadlineOffsetDays: 13,
    isOpen: true,
    preferenceMode: 'single',
    hasJd: true,
    popularity: 'medium',
    profiles: [
      { title: 'Data Engineer', compensation: '13 - 15 LPA', description: 'SQL warehousing, Spark pipelines, and data quality checks.' },
      { title: 'Data Analyst', compensation: '10 LPA', description: 'KPI modeling, cohort reporting, and visualization.' },
    ],
    rounds: [
      { name: 'SQL & Python Screening', offsetDays: 16, details: '60-minute hands-on query & data wrangling test' },
      { name: 'Technical Interview', offsetDays: 20, details: 'Schema design and ETL trade-offs' },
    ],
  },
  {
    companyIdx: 11,
    title: 'Cloud Systems Graduate Engineer',
    description: 'Multi-region cloud networking, storage engines, and infrastructure observability.',
    type: 'placement',
    minCgpa: 7.6,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'IT', 'ISE'],
    createdDaysAgo: 15,
    deadlineOffsetDays: 22,
    isOpen: true,
    preferenceMode: 'none',
    hasJd: false,
    popularity: 'medium',
    profiles: [
      { title: 'Cloud Engineer', compensation: '14 LPA', description: 'Cloud compute automation, container runtimes, and IAM.' },
    ],
    rounds: [
      { name: 'Online Technical Test', offsetDays: 25, details: 'OS, Linux, and coding exercises' },
      { name: 'Engineering Panel', offsetDays: null, details: 'TBA' },
    ],
  },
  {
    companyIdx: 12,
    title: 'Digital Payments Engineering Drive',
    description: 'UPI switch engineering, settlement reconciliation, and mobile API backends.',
    type: 'placement',
    minCgpa: 7.5,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'IT', 'ISE', 'ECE'],
    createdDaysAgo: 50,
    deadlineOffsetDays: -12,
    isOpen: false,
    preferenceMode: 'single',
    hasJd: true,
    popularity: 'high',
    profiles: [
      { title: 'Backend Developer', compensation: '15 LPA', description: 'High-availability Java/Go payment services.' },
      { title: 'QA Automation Engineer', compensation: '10.5 LPA', description: 'Automated transaction regression and load testing.' },
    ],
    rounds: [
      { name: 'Coding Assessment', offsetDays: -10, details: 'Completed' },
      { name: 'Technical Round', offsetDays: -6, details: 'Completed' },
      { name: 'HR Round', offsetDays: -3, details: 'Completed' },
    ],
  },
  {
    companyIdx: 13,
    title: 'Core Software Product Development',
    description: 'Desktop and cloud developer tools, language compilers, and collaborative web workspaces.',
    type: 'placement',
    minCgpa: 7.2,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'IT', 'ISE', 'DS'],
    createdDaysAgo: 30,
    deadlineOffsetDays: 8,
    isOpen: true,
    preferenceMode: 'ranked_two',
    hasJd: true,
    popularity: 'high',
    profiles: [
      { title: 'Software Development Engineer', compensation: '14 - 16 LPA', description: 'Core backend & storage engine engineering.' },
      { title: 'Frontend Developer', compensation: '12.5 LPA', description: 'Accessible React design systems and rich editors.' },
    ],
    rounds: [
      { name: 'Online Coding Assessment', offsetDays: 11, details: 'Algorithms and practical code review' },
      { name: 'Technical Interview', offsetDays: 15, details: 'Pair debugging and design discussion' },
      { name: 'HR Interview', offsetDays: 18, details: 'Culture and offer alignment' },
    ],
  },
  {
    companyIdx: 14,
    title: 'Graduate Engineer Trainee — Manufacturing & Controls',
    description: 'Rotational engineering program across plant automation, CAD validation, and quality engineering.',
    type: 'placement',
    minCgpa: 6.0,
    maxBacklogs: 2,
    allowedBranches: ['ME', 'EEE', 'CPS'],
    createdDaysAgo: 22,
    deadlineOffsetDays: 17,
    isOpen: true,
    preferenceMode: 'none',
    hasJd: true,
    popularity: 'niche',
    profiles: [
      { title: 'Graduate Engineer Trainee', compensation: '7.5 - 8.5 LPA', description: '12-month rotational engineering track in automation & QA.' },
    ],
    rounds: [
      { name: 'Aptitude & Engineering Fundamentals', offsetDays: 20, details: 'Core mechanical & electrical concepts' },
      { name: 'Group Discussion', offsetDays: 23, details: 'Engineering ethics & manufacturing case' },
      { name: 'Technical + HR Panel', offsetDays: 25, details: 'Final campus interview' },
    ],
  },
  {
    companyIdx: 15,
    title: 'VLSI Verification & Physical Design',
    description: 'SoC verification methodologies, synthesis flows, and silicon bring-up validation.',
    type: 'placement',
    minCgpa: 8.0,
    maxBacklogs: 0,
    allowedBranches: ['ECE', 'EEE'],
    createdDaysAgo: 27,
    deadlineOffsetDays: 10,
    isOpen: true,
    preferenceMode: 'none',
    hasJd: true,
    popularity: 'niche',
    profiles: [
      { title: 'Semiconductor Design Engineer', compensation: '17 - 20 LPA', description: 'UVM verification, STA, and low-power design.' },
    ],
    rounds: [
      { name: 'VLSI Technical Test', offsetDays: 13, details: 'CMOS, Verilog, and timing analysis' },
      { name: 'Technical Interviews I & II', offsetDays: 17, details: 'Deep dive with silicon architects' },
    ],
  },
  {
    companyIdx: 16,
    title: 'Application Security & Red Team Associate',
    description: 'Hands-on web/API penetration testing, secure code auditing, and DevSecOps integration.',
    type: 'placement',
    minCgpa: 7.0,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'IT', 'ISE', 'CPS'],
    createdDaysAgo: 3,
    deadlineOffsetDays: 26,
    isOpen: true,
    preferenceMode: 'none',
    hasJd: false,
    popularity: 'new',
    profiles: [
      { title: 'Cybersecurity Analyst', compensation: null, description: 'AppSec reviews, API fuzzing, and remediation verification (compensation shared during PPT).' },
    ],
    rounds: [
      { name: 'Capture-the-Flag Screening', offsetDays: 29, details: 'Web & API security lab challenge' },
      { name: 'Technical Interview', offsetDays: null, details: 'Schedule TBA' },
    ],
  },
  {
    companyIdx: 17,
    title: 'Quantitative Research & AI Systems',
    description: 'Low-latency C++/Python analytics and statistical modeling for algorithmic market research.',
    type: 'placement',
    minCgpa: 8.5,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'DS', 'IT', 'ECE'],
    createdDaysAgo: 36,
    deadlineOffsetDays: -3,
    isOpen: true, // Intentionally marked open with passed deadline to exercise expired-open handling!
    preferenceMode: 'single',
    hasJd: true,
    popularity: 'medium',
    profiles: [
      { title: 'AI Engineer', compensation: '22 - 26 LPA', description: 'Low-latency inference engines and quantitative modeling.' },
      { title: 'Software Development Engineer', compensation: '20 - 24 LPA', description: 'High-frequency C++ data feeds and risk engines.' },
    ],
    rounds: [
      { name: 'Quantitative & Coding Test', offsetDays: -1, details: 'Probability, math puzzles, and C++/Python' },
      { name: 'Technical Panel', offsetDays: 4, details: 'Shortlisted candidates invited' },
    ],
  },
  {
    companyIdx: 18,
    title: 'Connected Vehicle Software Drive',
    description: 'In-vehicle infotainment, telematics cloud ingestion, and ADAS perception pipelines.',
    type: 'placement',
    minCgpa: 7.0,
    maxBacklogs: 1,
    allowedBranches: ['CSE', 'ECE', 'EEE', 'ME', 'CPS'],
    createdDaysAgo: 19,
    deadlineOffsetDays: 14,
    isOpen: true,
    preferenceMode: 'ranked_two',
    hasJd: true,
    popularity: 'medium',
    profiles: [
      { title: 'Embedded Systems Engineer', compensation: '11.5 LPA', description: 'AUTOSAR/Linux ECU telemetry and CAN messaging.' },
      { title: 'Backend Developer', compensation: '12 LPA', description: 'Fleet telemetry ingestion APIs and diagnostics.' },
    ],
    rounds: [
      { name: 'Online Assessment', offsetDays: 17, details: 'C/C++ or Python coding + aptitude' },
      { name: 'Technical Interview', offsetDays: 21, details: 'Embedded/backend track interview' },
      { name: 'HR Round', offsetDays: 24, details: 'Offer finalization' },
    ],
  },
  {
    companyIdx: 19,
    title: 'SaaS Product Engineering Intake',
    description: 'Customer-facing workflow automation tools, responsive React frontends, and GraphQL/REST backends.',
    type: 'placement',
    minCgpa: 6.5,
    maxBacklogs: 1,
    allowedBranches: ['CSE', 'IT', 'ISE', 'DS'],
    createdDaysAgo: 2,
    deadlineOffsetDays: 25,
    isOpen: true,
    preferenceMode: 'single',
    hasJd: false,
    popularity: 'new',
    profiles: [
      { title: 'Full Stack Developer', compensation: '11 - 13 LPA', description: 'End-to-end feature ownership across React and Node.' },
      { title: 'Product Analyst', compensation: '9.5 LPA', description: 'Customer telemetry, funnel analytics, and SQL insights.' },
    ],
    rounds: [
      { name: 'Take-Home / Online Coding Round', offsetDays: 28, details: 'Practical API & UI problem' },
      { name: 'Managerial Interview', offsetDays: null, details: 'TBA' },
    ],
  },
  {
    companyIdx: 2,
    recruiterOffset: 1,
    title: 'Risk Analytics & Fraud Detection Drive',
    description: 'Real-time transaction scoring models and SQL risk investigation workflows.',
    type: 'placement',
    minCgpa: 7.5,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'DS', 'IT', 'ISE'],
    createdDaysAgo: 42,
    deadlineOffsetDays: -8,
    isOpen: false,
    preferenceMode: 'none',
    hasJd: false,
    popularity: 'medium',
    profiles: [
      { title: 'Data Scientist', compensation: '15 LPA', description: 'Anomaly scoring, precision-recall optimization, and feature stores.' },
    ],
    rounds: [
      { name: 'Analytics Case Test', offsetDays: -6, details: 'Completed' },
      { name: 'Technical Interview', offsetDays: -3, details: 'Completed' },
    ],
  },
  {
    companyIdx: 5,
    recruiterOffset: 1,
    title: 'Enterprise Cloud Transformation Associate',
    description: 'Graduate engineer hiring for enterprise ERP modernization, integration APIs, and QA.',
    type: 'placement',
    minCgpa: 6.2,
    maxBacklogs: 2,
    allowedBranches: [],
    createdDaysAgo: 38,
    deadlineOffsetDays: -5,
    isOpen: false,
    preferenceMode: 'none',
    hasJd: false,
    popularity: 'high',
    profiles: [
      { title: 'Graduate Engineer Trainee', compensation: '7 LPA', description: 'Enterprise software delivery and integration consulting.' },
    ],
    rounds: [
      { name: 'Aptitude Test', offsetDays: -3, details: 'Completed' },
      { name: 'Technical & HR Panel', offsetDays: -1, details: 'Completed' },
    ],
  },
  {
    companyIdx: 7,
    recruiterOffset: 1,
    title: 'Enterprise QA & Release Engineering',
    description: 'Automated testing frameworks, regression infrastructure, and CI quality gates.',
    type: 'placement',
    minCgpa: 6.0,
    maxBacklogs: 1,
    allowedBranches: ['CSE', 'IT', 'ISE', 'ECE'],
    createdDaysAgo: 14,
    deadlineOffsetDays: 21,
    isOpen: true,
    preferenceMode: 'none',
    hasJd: false,
    popularity: 'medium',
    profiles: [
      { title: 'QA Automation Engineer', compensation: '9 - 10.5 LPA', description: 'Playwright, API testing, and CI pipeline ownership.' },
    ],
    rounds: [
      { name: 'Testing & Scripting Assessment', offsetDays: 24, details: 'SQL, JavaScript/Python, and bug triage' },
      { name: 'Technical Interview', offsetDays: 28, details: 'Test strategy walkthrough' },
    ],
  },
  {
    companyIdx: 3,
    recruiterOffset: 1,
    title: 'LLM & Applied NLP Engineering',
    description: 'Document retrieval pipelines, evaluation harnesses, and enterprise search systems.',
    type: 'placement',
    minCgpa: 7.8,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'DS', 'IT', 'ISE'],
    createdDaysAgo: 1,
    deadlineOffsetDays: 29,
    isOpen: true,
    preferenceMode: 'none',
    hasJd: true,
    popularity: 'new',
    profiles: [
      { title: 'AI Engineer', compensation: '16 - 20 LPA', description: 'Retrieval pipelines, evaluation benchmarks, and Python backend services.' },
    ],
    rounds: [
      { name: 'Python & NLP Assessment', offsetDays: 31, details: 'Practical evaluation & coding test' },
      { name: 'Technical Interview', offsetDays: null, details: 'TBA' },
    ],
  },

  // ---- 15 Internship Drives ----
  {
    companyIdx: 0,
    title: 'Summer Software Engineering Internship',
    description: '10-week summer engineering internship with pre-placement offer (PPO) evaluation.',
    type: 'internship',
    minCgpa: 7.5,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'IT', 'ISE', 'DS'],
    createdDaysAgo: 26,
    deadlineOffsetDays: 12,
    isOpen: true,
    preferenceMode: 'ranked_two',
    hasJd: true,
    popularity: 'high',
    profiles: [
      { title: 'Backend Intern', compensation: '₹55,000 / month', description: 'API reliability and PostgreSQL performance tooling.' },
      { title: 'Frontend Intern', compensation: '₹50,000 / month', description: 'Design system components and React dashboards.' },
    ],
    rounds: [
      { name: 'Online Coding Assessment', offsetDays: 15, details: '60-minute coding round' },
      { name: 'Technical Interview', offsetDays: 19, details: 'DSA and project walkthrough' },
    ],
  },
  {
    companyIdx: 1,
    recruiterOffset: 1,
    title: 'Embedded & VLSI Summer Internship',
    description: 'Hands-on hardware verification and firmware bring-up internship in Bengaluru.',
    type: 'internship',
    minCgpa: 7.4,
    maxBacklogs: 0,
    allowedBranches: ['ECE', 'EEE', 'CPS'],
    createdDaysAgo: 22,
    deadlineOffsetDays: 16,
    isOpen: true,
    preferenceMode: 'single',
    hasJd: true,
    popularity: 'medium',
    profiles: [
      { title: 'Embedded Firmware Intern', compensation: '₹40,000 / month', description: 'C driver validation and oscilloscope bring-up.' },
      { title: 'RTL Verification Intern', compensation: '₹45,000 / month', description: 'SystemVerilog testbenches and coverage analysis.' },
    ],
    rounds: [
      { name: 'Core Electronics Screening', offsetDays: 19, details: 'Digital design & C test' },
      { name: 'Technical Interview', offsetDays: 23, details: 'Lab project discussion' },
    ],
  },
  {
    companyIdx: 2,
    title: 'FinTech Backend & Data Internship',
    description: '6-month spring/summer internship working alongside payments and risk engineering squads.',
    type: 'internship',
    minCgpa: 7.8,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'IT', 'ISE', 'DS'],
    createdDaysAgo: 24,
    deadlineOffsetDays: 10,
    isOpen: true,
    preferenceMode: 'single',
    hasJd: true,
    popularity: 'high',
    profiles: [
      { title: 'Backend Engineering Intern', compensation: '₹60,000 / month', description: 'Settlement microservices and API testing.' },
      { title: 'Data Analytics Intern', compensation: '₹45,000 / month', description: 'SQL merchant analytics and risk reporting.' },
    ],
    rounds: [
      { name: 'Coding & SQL Test', offsetDays: 13, details: 'Online test' },
      { name: 'Technical Interview', offsetDays: 17, details: 'Engineering panel' },
    ],
  },
  {
    companyIdx: 3,
    title: 'Machine Learning Research Internship',
    description: 'Applied forecasting and computer vision internship with publication and PPO opportunities.',
    type: 'internship',
    minCgpa: 8.0,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'DS', 'IT', 'ECE'],
    createdDaysAgo: 20,
    deadlineOffsetDays: 15,
    isOpen: true,
    preferenceMode: 'none',
    hasJd: true,
    popularity: 'medium',
    profiles: [
      { title: 'Machine Learning Intern', compensation: '₹50,000 / month', description: 'Feature engineering, PyTorch training, and error analysis.' },
    ],
    rounds: [
      { name: 'ML & Python Assessment', offsetDays: 18, details: 'Applied modeling exercises' },
      { name: 'Research Interview', offsetDays: 22, details: 'Paper & project critique' },
    ],
  },
  {
    companyIdx: 4,
    recruiterOffset: 1,
    title: 'Cybersecurity Operations Internship',
    description: 'Hands-on exposure to vulnerability scanning, cloud IAM audits, and threat hunting.',
    type: 'internship',
    minCgpa: 7.0,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'IT', 'ISE', 'CPS', 'ECE'],
    createdDaysAgo: 17,
    deadlineOffsetDays: 19,
    isOpen: true,
    preferenceMode: 'none',
    hasJd: false,
    popularity: 'niche',
    profiles: [
      { title: 'Security Analyst Intern', compensation: '₹35,000 / month', description: 'SIEM rules, log triage, and AppSec verification.' },
    ],
    rounds: [
      { name: 'Security Fundamentals Quiz', offsetDays: 22, details: 'Networking and web security' },
      { name: 'Technical Interview', offsetDays: 26, details: 'Scenario walkthrough' },
    ],
  },
  {
    companyIdx: 5,
    title: 'Business & Product Analytics Internship',
    description: '8-week summer internship supporting enterprise consulting engagements and SQL dashboards.',
    type: 'internship',
    minCgpa: 6.0,
    maxBacklogs: 1,
    allowedBranches: [],
    createdDaysAgo: 31,
    deadlineOffsetDays: 7,
    isOpen: true,
    preferenceMode: 'none',
    hasJd: true,
    popularity: 'high',
    profiles: [
      { title: 'Business Analyst Intern', compensation: '₹30,000 / month', description: 'SQL reporting, stakeholder decks, and process mapping.' },
    ],
    rounds: [
      { name: 'Aptitude & Case Screening', offsetDays: 10, details: 'Quantitative & logical reasoning' },
      { name: 'Case Interview', offsetDays: 14, details: 'Structured problem solving' },
    ],
  },
  {
    companyIdx: 6,
    recruiterOffset: 1,
    title: 'Robotics & IoT Prototyping Internship',
    description: 'Summer lab internship building ROS2 perception modules and industrial telemetry nodes.',
    type: 'internship',
    minCgpa: 6.5,
    maxBacklogs: 1,
    allowedBranches: ['CPS', 'ECE', 'EEE', 'ME'],
    createdDaysAgo: 16,
    deadlineOffsetDays: 20,
    isOpen: true,
    preferenceMode: 'none',
    hasJd: false,
    popularity: 'niche',
    profiles: [
      { title: 'IoT & Robotics Intern', compensation: '₹32,000 / month', description: 'ROS2 nodes, sensor calibration, and embedded Linux.' },
    ],
    rounds: [
      { name: 'Technical Screening', offsetDays: 23, details: 'Embedded C++ and control basics' },
      { name: 'Lab Interview', offsetDays: null, details: 'TBA' },
    ],
  },
  {
    companyIdx: 7,
    title: 'Full Stack & QA Summer Internship',
    description: 'Collaborative 10-week product engineering internship across UI, APIs, and E2E testing.',
    type: 'internship',
    minCgpa: 7.0,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'IT', 'ISE'],
    createdDaysAgo: 34,
    deadlineOffsetDays: -2,
    isOpen: true, // Expired while marked open
    preferenceMode: 'single',
    hasJd: false,
    popularity: 'medium',
    profiles: [
      { title: 'Full Stack Intern', compensation: '₹40,000 / month', description: 'TypeScript web features and REST endpoints.' },
      { title: 'QA Automation Intern', compensation: '₹30,000 / month', description: 'Automated browser test suites and CI stability.' },
    ],
    rounds: [
      { name: 'Coding Screening', offsetDays: 1, details: 'Completed' },
      { name: 'Technical Interview', offsetDays: 5, details: 'Scheduled for shortlisted applicants' },
    ],
  },
  {
    companyIdx: 8,
    title: 'Telecom Network Software Internship',
    description: 'Summer internship in 5G packet telemetry and automated network diagnostics.',
    type: 'internship',
    minCgpa: 6.8,
    maxBacklogs: 1,
    allowedBranches: ['ECE', 'EEE', 'CSE', 'IT'],
    createdDaysAgo: 44,
    deadlineOffsetDays: -9,
    isOpen: false,
    preferenceMode: 'none',
    hasJd: false,
    popularity: 'niche',
    profiles: [
      { title: 'Network Engineering Intern', compensation: '₹28,000 / month', description: 'Packet capture analysis and Python automation.' },
    ],
    rounds: [
      { name: 'Networking Test', offsetDays: -7, details: 'Completed' },
      { name: 'Technical Interview', offsetDays: -4, details: 'Completed' },
    ],
  },
  {
    companyIdx: 10,
    title: 'Data Engineering Summer Internship',
    description: 'Build automated ingestion connectors, dbt transformations, and quality monitors.',
    type: 'internship',
    minCgpa: 7.2,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'DS', 'IT', 'ISE'],
    createdDaysAgo: 18,
    deadlineOffsetDays: 17,
    isOpen: true,
    preferenceMode: 'none',
    hasJd: true,
    popularity: 'medium',
    profiles: [
      { title: 'Data Engineering Intern', compensation: '₹42,000 / month', description: 'SQL pipelines, Python orchestration, and data validation.' },
    ],
    rounds: [
      { name: 'SQL & Python Test', offsetDays: 20, details: 'Hands-on queries and scripting' },
      { name: 'Technical Interview', offsetDays: 24, details: 'Data modeling walkthrough' },
    ],
  },
  {
    companyIdx: 11,
    title: 'Cloud & DevOps Summer Internship',
    description: 'Container security, deployment automation, and cloud cost telemetry internship.',
    type: 'internship',
    minCgpa: 7.2,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'IT', 'ISE', 'ECE'],
    createdDaysAgo: 46,
    deadlineOffsetDays: -11,
    isOpen: false,
    preferenceMode: 'none',
    hasJd: false,
    popularity: 'medium',
    profiles: [
      { title: 'Cloud DevOps Intern', compensation: '₹38,000 / month', description: 'Docker builds, CI workflows, and Linux observability.' },
    ],
    rounds: [
      { name: 'Linux & Scripting Test', offsetDays: -8, details: 'Completed' },
      { name: 'Technical Interview', offsetDays: -5, details: 'Completed' },
    ],
  },
  {
    companyIdx: 13,
    title: 'Developer Tools Engineering Internship',
    description: 'Summer internship building CLI utilities, TypeScript SDKs, and developer documentation.',
    type: 'internship',
    minCgpa: 6.5,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'IT', 'ISE'],
    createdDaysAgo: 12,
    deadlineOffsetDays: 21,
    isOpen: true,
    preferenceMode: 'none',
    hasJd: true,
    popularity: 'medium',
    profiles: [
      { title: 'Software Engineering Intern', compensation: '₹45,000 / month', description: 'TypeScript SDKs, automated tests, and build tooling.' },
    ],
    rounds: [
      { name: 'Practical Coding Round', offsetDays: 24, details: 'Small codebase debugging exercise' },
      { name: 'Engineering Interview', offsetDays: 28, details: 'Code review & design chat' },
    ],
  },
  {
    companyIdx: 14,
    title: 'Industrial Design & CAD Internship',
    description: 'Summer plant engineering internship focused on fixture design, FEA, and shop-floor automation.',
    type: 'internship',
    minCgpa: 6.0,
    maxBacklogs: 2,
    allowedBranches: ['ME', 'EEE', 'CPS'],
    createdDaysAgo: 20,
    deadlineOffsetDays: 14,
    isOpen: true,
    preferenceMode: 'none',
    hasJd: false,
    popularity: 'niche',
    profiles: [
      { title: 'Mechanical Engineering Intern', compensation: '₹25,000 / month', description: 'SolidWorks assemblies, tolerance analysis, and testing.' },
    ],
    rounds: [
      { name: 'Core Domain Screening', offsetDays: 17, details: 'Mechanics, CAD, and manufacturing basics' },
      { name: 'Technical Interview', offsetDays: 21, details: 'Portfolio/project review' },
    ],
  },
  {
    companyIdx: 18,
    title: 'Connected Mobility Software Internship',
    description: 'Work on vehicle telemetry APIs and embedded diagnostics dashboards.',
    type: 'internship',
    minCgpa: 7.0,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'ECE', 'CPS', 'EEE'],
    createdDaysAgo: 2,
    deadlineOffsetDays: 27,
    isOpen: true,
    preferenceMode: 'none',
    hasJd: false,
    popularity: 'new',
    profiles: [
      { title: 'Mobility Software Intern', compensation: null, description: 'Telemetry ingestion and embedded testing (stipend shared during orientation).' },
    ],
    rounds: [
      { name: 'Online Assessment', offsetDays: 30, details: 'Programming and embedded fundamentals' },
      { name: 'Technical Panel', offsetDays: null, details: 'TBA' },
    ],
  },
  {
    companyIdx: 19,
    title: 'Frontend & Product Design Engineering Intern',
    description: 'Build accessible interfaces, interactive tables, and frontend performance instrumentation.',
    type: 'internship',
    minCgpa: 6.8,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'IT', 'ISE', 'DS'],
    createdDaysAgo: 38,
    deadlineOffsetDays: -6,
    isOpen: false,
    preferenceMode: 'none',
    hasJd: false,
    popularity: 'medium',
    profiles: [
      { title: 'Frontend Developer Intern', compensation: '₹35,000 / month', description: 'React, CSS architecture, and accessibility auditing.' },
    ],
    rounds: [
      { name: 'UI Coding Assignment', offsetDays: -4, details: 'Completed' },
      { name: 'Technical Interview', offsetDays: -2, details: 'Completed' },
    ],
  },
];

const BRANCH_WEIGHTS = [
  { item: 'CSE', weight: 62 },
  { item: 'IT', weight: 36 },
  { item: 'ECE', weight: 42 },
  { item: 'ISE', weight: 28 },
  { item: 'DS', weight: 26 },
  { item: 'EEE', weight: 22 },
  { item: 'ME', weight: 20 },
  { item: 'CPS', weight: 14 },
];

const CGPA_REASONS = [
  'Latest semester results published on university portal',
  'Revaluation results updated for core engineering paper',
  'Academic transcript correction issued by exam cell',
  'Supplementary examination results published',
  'Incorrect CGPA entered during initial registration',
  'Semester 6 grade card finalized after lab re-evaluation',
];

const REJECTION_NOTES = [
  'Attached grade card is missing semester credit summary; please re-upload.',
  'Requested CGPA does not match registrar provisional sheet (verified 0.18 lower).',
  'Revaluation result not yet finalized on controller of examinations portal.',
  'No supporting grade summary attached for a correction exceeding 0.40 points.',
];

const APPROVAL_NOTES = [
  'Verified against official semester grade sheet.',
  'Confirmed with controller of examinations transcript update.',
  'Approved following revaluation record verification.',
  'Verified against updated university academic ledger.',
];

const ADMIN_OVERRIDE_NOTES = [
  'Approved by placement committee following late medical leave extension.',
  'Dean placement waiver granted for interdisciplinary robotics project record.',
  'Approved post-deadline entry due to university examination clash.',
  'Special placement cell authorization for dual-track evaluation.',
];

export interface BuildDemoDatasetOptions {
  /** Existing administrator UUID to preserve when seeding into an initialized database. */
  adminId?: string;
}

export function buildDemoDataset(opts: BuildDemoDatasetOptions = {}): DemoDataset {
  const rng = new SeededRng(20260415);

  const admin = {
    id: opts.adminId ?? deterministicUuid('admin:placement'),
    name: 'Dr. Rajeshwari Iyer',
    email: 'admin@oh.dev',
  };

  // 1. 20 Companies + 28 Recruiters
  const companies: DemoCompany[] = [];
  const recruiters: DemoRecruiter[] = [];
  const companyRecruiters = new Map<string, DemoRecruiter[]>();

  for (let i = 0; i < COMPANIES_SPEC.length; i++) {
    const spec = COMPANIES_SPEC[i];
    const companyId = deterministicUuid(`company:${i}:${spec.name}`);
    companies.push({ id: companyId, name: spec.name, industry: spec.industry });
    const list: DemoRecruiter[] = [];
    for (let rIdx = 0; rIdx < spec.recruiters.length; rIdx++) {
      const rSpec = spec.recruiters[rIdx];
      const recEmail = rSpec.email ?? `${rSpec.handle}@${spec.domain}`;
      const rec: DemoRecruiter = {
        id: deterministicUuid(`recruiter:${companyId}:${recEmail}`),
        name: rSpec.name,
        email: recEmail,
        companyId,
        companyName: spec.name,
      };
      recruiters.push(rec);
      list.push(rec);
    }
    companyRecruiters.set(companyId, list);
  }

  // 2. 250 Students (first 8 are designated showcase & @oh.dev demo accounts, remaining 242 deterministically generated)
  const branchSeq = new Map<string, number>();
  function nextRegNo(gradYear: number, branch: string): string {
    const enrollYear = gradYear - 4;
    const key = `${enrollYear}:${branch}`;
    const n = (branchSeq.get(key) ?? 0) + 1;
    branchSeq.set(key, n);
    return `${enrollYear}${branch}${String(n).padStart(3, '0')}`;
  }

  const students: DemoStudent[] = [];
  const usedEmails = new Set<string>();

  const designatedStudents: Array<{
    name: string;
    email: string;
    branch: string;
    graduationYear: number;
    verifiedCgpa: number;
    initialCgpa: number;
    backlogs: number;
    hasResume: boolean;
    activityTier: DemoStudent['activityTier'];
  }> = [
    {
      name: 'Aarav Sharma',
      email: 'aarav.sharma@campus-demo.edu',
      branch: 'CSE',
      graduationYear: 2026,
      verifiedCgpa: 8.92,
      initialCgpa: 8.92,
      backlogs: 0,
      hasResume: true,
      activityTier: 'high',
    },
    {
      name: 'Meera Nair',
      email: 'meera.nair@campus-demo.edu',
      branch: 'CSE',
      graduationYear: 2026,
      verifiedCgpa: 7.82,
      initialCgpa: 7.82,
      backlogs: 0,
      hasResume: true,
      activityTier: 'moderate',
    },
    {
      name: 'Karthik Reddy',
      email: 'karthik.reddy@campus-demo.edu',
      branch: 'IT',
      graduationYear: 2026,
      verifiedCgpa: 8.22,
      initialCgpa: 7.65,
      backlogs: 0,
      hasResume: true,
      activityTier: 'moderate',
    },
    {
      name: 'Divya Krishnan',
      email: 'divya.krishnan@campus-demo.edu',
      branch: 'ECE',
      graduationYear: 2026,
      verifiedCgpa: 7.45,
      initialCgpa: 7.45,
      backlogs: 0,
      hasResume: true,
      activityTier: 'selective',
    },
    {
      name: 'Rohit Patel',
      email: 'rohit.patel@campus-demo.edu',
      branch: 'ME',
      graduationYear: 2026,
      verifiedCgpa: 6.35,
      initialCgpa: 6.35,
      backlogs: 2,
      hasResume: true,
      activityTier: 'selective',
    },
    {
      name: 'Asha Rao',
      email: 'asha@oh.dev',
      branch: 'CSE',
      graduationYear: 2026,
      verifiedCgpa: 8.7,
      initialCgpa: 8.7,
      backlogs: 0,
      hasResume: true,
      activityTier: 'high',
    },
    {
      name: 'Ben Thomas',
      email: 'ben@oh.dev',
      branch: 'ECE',
      graduationYear: 2026,
      verifiedCgpa: 7.1,
      initialCgpa: 7.1,
      backlogs: 1,
      hasResume: true,
      activityTier: 'moderate',
    },
    {
      name: 'Chitra Nair',
      email: 'chitra@oh.dev',
      branch: 'CSE',
      graduationYear: 2026,
      verifiedCgpa: 6.4,
      initialCgpa: 6.4,
      backlogs: 0,
      hasResume: true,
      activityTier: 'selective',
    },
  ];

  for (const d of designatedStudents) {
    const id = deterministicUuid(`student:${d.email}`);
    usedEmails.add(d.email);
    students.push({
      id,
      name: d.name,
      email: d.email,
      registrationNumber: nextRegNo(d.graduationYear, d.branch),
      branch: d.branch,
      graduationYear: d.graduationYear,
      verifiedCgpa: d.verifiedCgpa,
      initialCgpa: d.initialCgpa,
      backlogs: d.backlogs,
      resumeKey: d.hasResume ? `resumes/${id}/${deterministicUuid(`resume:${id}:v1`)}.pdf` : null,
      activityTier: d.activityTier,
    });
  }

  for (let i = designatedStudents.length; i < 250; i++) {
    const first = rng.pick(FIRST_NAMES);
    const last = rng.pick(LAST_NAMES);
    const name = `${first} ${last}`;
    let email = `${first.toLowerCase()}.${last.toLowerCase()}@campus-demo.edu`;
    let suffix = 2;
    while (usedEmails.has(email)) {
      email = `${first.toLowerCase()}.${last.toLowerCase()}${suffix}@campus-demo.edu`;
      suffix++;
    }
    usedEmails.add(email);

    const branch = rng.weightedPick(BRANCH_WEIGHTS);
    const graduationYear = rng.next() < 0.78 ? 2026 : 2027;
    const cgpa = rng.realisticCgpa();
    const backlogRoll = rng.next();
    const backlogs = backlogRoll < 0.82 ? 0 : backlogRoll < 0.94 ? 1 : backlogRoll < 0.98 ? 2 : 3;

    const activityRoll = rng.next();
    const activityTier: DemoStudent['activityTier'] =
      activityRoll < 0.14
        ? 'inactive'
        : activityRoll < 0.50
          ? 'selective'
          : activityRoll < 0.86
            ? 'moderate'
            : 'high';

    const hasResume = activityTier === 'inactive' ? rng.next() < 0.35 : true;
    const id = deterministicUuid(`student:${email}`);
    students.push({
      id,
      name,
      email,
      registrationNumber: nextRegNo(graduationYear, branch),
      branch,
      graduationYear,
      verifiedCgpa: cgpa,
      initialCgpa: cgpa,
      backlogs,
      resumeKey: hasResume ? `resumes/${id}/${deterministicUuid(`resume:${id}:v1`)}.pdf` : null,
      activityTier,
    });
  }

  // 3. 40 Drives (~65 job profiles, ~105+ selection rounds)
  const drives: DemoDrive[] = DRIVES_SPEC.map((spec, idx) => {
    const company = companies[spec.companyIdx];
    const companyRecs = companyRecruiters.get(company.id)!;
    const rec = companyRecs[spec.recruiterOffset ?? 0] ?? companyRecs[0];
    const driveId = deterministicUuid(`drive:${idx}:${company.name}:${spec.title}`);

    const profiles: DemoJobProfile[] = spec.profiles.map((p, pIdx) => ({
      id: deterministicUuid(`profile:${driveId}:${pIdx}:${p.title}`),
      title: p.title,
      compensation: p.compensation,
      description: p.description,
      sortOrder: pIdx,
    }));

    const rounds: DemoJobRound[] = spec.rounds.map((r, rIdx) => ({
      id: deterministicUuid(`round:${driveId}:${rIdx}:${r.name}`),
      name: r.name,
      scheduledAtOffsetDays: r.offsetDays,
      details: r.details,
      sortOrder: rIdx,
    }));

    return {
      id: driveId,
      companyId: company.id,
      companyName: company.name,
      createdByRecruiterId: rec.id,
      title: spec.title,
      description: spec.description,
      type: spec.type,
      minCgpa: spec.minCgpa,
      maxBacklogs: spec.maxBacklogs,
      allowedBranches: spec.allowedBranches,
      createdAtOffsetDays: -spec.createdDaysAgo,
      deadlineOffsetDays: spec.deadlineOffsetDays,
      isOpen: spec.isOpen,
      preferenceMode: spec.preferenceMode,
      jdKey: spec.hasJd ? `jds/${company.id}/${deterministicUuid(`jd:${driveId}`)}.pdf` : null,
      popularity: spec.popularity,
      profiles,
      rounds,
    };
  });

  // 4. 36 Synthetic CGPA Change Requests (generated BEFORE applications so approved students have accurate verified CGPAs!)
  const cgpaRequests: DemoCgpaRequest[] = [];
  const studentsWithPending = new Set<string>();

  function makeCgpaDocKey(studentId: string, reqId: string, attach: boolean): string | null {
    return attach ? `cgpa-docs/${studentId}/${deterministicUuid(`cgpa-doc:${reqId}`)}.pdf` : null;
  }

  // Designated student #1 (Meera Nair): 1 pending request (7.82 -> 8.34) with supporting PDF
  {
    const meera = students[1];
    const reqId = deterministicUuid('cgpa-req:meera-pending');
    studentsWithPending.add(meera.id);
    cgpaRequests.push({
      id: reqId,
      studentId: meera.id,
      previousCgpa: 7.82,
      requestedCgpa: 8.34,
      reason: 'Semester 6 results published on university portal',
      documentKey: makeCgpaDocKey(meera.id, reqId, true),
      status: 'pending',
      reviewedById: null,
      reviewNote: null,
      createdAtOffsetDays: -2,
      reviewedAtOffsetDays: null,
    });
  }

  // Designated student #2 (Karthik Reddy): 1 earlier withdrawn + 1 approved (7.65 -> 8.22)
  {
    const karthik = students[2];
    const wId = deterministicUuid('cgpa-req:karthik-withdrawn');
    cgpaRequests.push({
      id: wId,
      studentId: karthik.id,
      previousCgpa: 7.65,
      requestedCgpa: 8.25,
      reason: 'Incorrect CGPA entered during initial registration (typo in draft request)',
      documentKey: null,
      status: 'withdrawn',
      reviewedById: null,
      reviewNote: null,
      createdAtOffsetDays: -14,
      reviewedAtOffsetDays: null,
    });

    const aId = deterministicUuid('cgpa-req:karthik-approved');
    cgpaRequests.push({
      id: aId,
      studentId: karthik.id,
      previousCgpa: 7.65,
      requestedCgpa: 8.22,
      reason: 'Revaluation results updated for core engineering paper',
      documentKey: makeCgpaDocKey(karthik.id, aId, true),
      status: 'approved',
      reviewedById: admin.id,
      reviewNote: 'Verified against official semester grade sheet.',
      createdAtOffsetDays: -12,
      reviewedAtOffsetDays: -10,
    });
  }

  // Designated student #3 (Divya Krishnan): 1 rejected request (7.45 -> 8.10), verified stays 7.45
  {
    const divya = students[3];
    const rId = deterministicUuid('cgpa-req:divya-rejected');
    cgpaRequests.push({
      id: rId,
      studentId: divya.id,
      previousCgpa: 7.45,
      requestedCgpa: 8.1,
      reason: 'Latest semester results published on university portal',
      documentKey: makeCgpaDocKey(divya.id, rId, true),
      status: 'rejected',
      reviewedById: admin.id,
      reviewNote: 'Attached grade card is missing semester credit summary; please re-upload.',
      createdAtOffsetDays: -8,
      reviewedAtOffsetDays: -6,
    });
  }

  // Remaining 32 CGPA requests across students[9..88]: 11 more pending, 10 more approved (incl. 2 decreases), 7 more rejected, 4 more withdrawn
  // Exclude designatedStudents (0..7) so advertised @oh.dev CGPAs remain exact.
  const poolIndices = rng.shuffle(Array.from({ length: 80 }, (_, k) => k + 9));
  let cursor = 0;

  // 11 additional pending (total 12 pending) — includes 2 decreases for academic corrections
  for (let i = 0; i < 11; i++) {
    const stu = students[poolIndices[cursor++]];
    if (studentsWithPending.has(stu.id)) continue;
    studentsWithPending.add(stu.id);
    const isDecrease = i < 2;
    const delta = isDecrease ? -rng.int(12, 35) / 100 : rng.int(18, 62) / 100;
    const requested = Math.max(6.0, Math.min(9.8, Math.round((stu.verifiedCgpa + delta) * 100) / 100));
    if (requested === stu.verifiedCgpa) continue;
    const reqId = deterministicUuid(`cgpa-req:pending:${i}:${stu.id}`);
    cgpaRequests.push({
      id: reqId,
      studentId: stu.id,
      previousCgpa: stu.verifiedCgpa,
      requestedCgpa: requested,
      reason: isDecrease
        ? 'Academic transcript correction issued by exam cell'
        : rng.pick(CGPA_REASONS),
      documentKey: makeCgpaDocKey(stu.id, reqId, i % 3 !== 0),
      status: 'pending',
      reviewedById: null,
      reviewNote: null,
      createdAtOffsetDays: -rng.int(1, 6),
      reviewedAtOffsetDays: null,
    });
  }

  // 10 additional approved (total 11 approved) — includes 2 decreases; updates stu.verifiedCgpa while preserving initialCgpa!
  for (let i = 0; i < 10; i++) {
    const stu = students[poolIndices[cursor++]];
    const isDecrease = i < 2;
    const delta = isDecrease ? -rng.int(10, 28) / 100 : rng.int(20, 58) / 100;
    const prev = stu.verifiedCgpa;
    const nextVal = Math.max(6.0, Math.min(9.8, Math.round((prev + delta) * 100) / 100));
    if (nextVal === prev) continue;
    stu.initialCgpa = prev;
    stu.verifiedCgpa = nextVal;

    const reqId = deterministicUuid(`cgpa-req:approved:${i}:${stu.id}`);
    const submittedAgo = rng.int(10, 22);
    cgpaRequests.push({
      id: reqId,
      studentId: stu.id,
      previousCgpa: prev,
      requestedCgpa: nextVal,
      reason: isDecrease
        ? 'Academic transcript correction issued by exam cell'
        : rng.pick(CGPA_REASONS),
      documentKey: makeCgpaDocKey(stu.id, reqId, i % 4 !== 0),
      status: 'approved',
      reviewedById: admin.id,
      reviewNote: rng.pick(APPROVAL_NOTES),
      createdAtOffsetDays: -submittedAgo,
      reviewedAtOffsetDays: -(submittedAgo - rng.int(1, 3)),
    });

    // Give 2 of these approved students an earlier historical rejected request too (multiple historical requests!)
    if (i < 2) {
      const oldRejId = deterministicUuid(`cgpa-req:hist-rej:${i}:${stu.id}`);
      cgpaRequests.push({
        id: oldRejId,
        studentId: stu.id,
        previousCgpa: prev,
        requestedCgpa: Math.min(9.8, Math.round((prev + 0.7) * 100) / 100),
        reason: 'Latest semester results published on university portal',
        documentKey: null,
        status: 'rejected',
        reviewedById: admin.id,
        reviewNote: rng.pick(REJECTION_NOTES),
        createdAtOffsetDays: -(submittedAgo + 6),
        reviewedAtOffsetDays: -(submittedAgo + 4),
      });
    }
  }

  // 7 additional rejected (total 10 rejected incl. 2 multi-history above + Divya)
  for (let i = 0; i < 6; i++) {
    const stu = students[poolIndices[cursor++]];
    const requested = Math.min(9.8, Math.round((stu.verifiedCgpa + rng.int(22, 65) / 100) * 100) / 100);
    if (requested === stu.verifiedCgpa) continue;
    const reqId = deterministicUuid(`cgpa-req:rejected:${i}:${stu.id}`);
    const submittedAgo = rng.int(6, 18);
    cgpaRequests.push({
      id: reqId,
      studentId: stu.id,
      previousCgpa: stu.verifiedCgpa,
      requestedCgpa: requested,
      reason: rng.pick(CGPA_REASONS),
      documentKey: makeCgpaDocKey(stu.id, reqId, i % 2 === 0),
      status: 'rejected',
      reviewedById: admin.id,
      reviewNote: rng.pick(REJECTION_NOTES),
      createdAtOffsetDays: -submittedAgo,
      reviewedAtOffsetDays: -(submittedAgo - rng.int(1, 3)),
    });
  }

  // 4 additional withdrawn (total 5 withdrawn)
  for (let i = 0; i < 4; i++) {
    const stu = students[poolIndices[cursor++]];
    const requested = Math.min(9.8, Math.round((stu.verifiedCgpa + rng.int(15, 45) / 100) * 100) / 100);
    if (requested === stu.verifiedCgpa) continue;
    const reqId = deterministicUuid(`cgpa-req:withdrawn:${i}:${stu.id}`);
    cgpaRequests.push({
      id: reqId,
      studentId: stu.id,
      previousCgpa: stu.verifiedCgpa,
      requestedCgpa: requested,
      reason: 'Incorrect CGPA entered during initial registration',
      documentKey: null,
      status: 'withdrawn',
      reviewedById: null,
      reviewNote: null,
      createdAtOffsetDays: -rng.int(5, 16),
      reviewedAtOffsetDays: null,
    });
  }

  // 5. Realistic Applications (~680–740 applications across 250 students & 40 drives)
  const applications: DemoApplication[] = [];
  const appliedPairs = new Set<string>();
  const studentAppCounts = new Map<string, number>();

  function maxAppsForTier(tier: DemoStudent['activityTier']): number {
    switch (tier) {
      case 'inactive':
        return 0;
      case 'selective':
        return rng.int(1, 2);
      case 'moderate':
        return rng.int(3, 5);
      case 'high':
        return rng.int(5, 8);
    }
  }

  const studentTargets = new Map<string, number>();
  for (const s of students) {
    studentTargets.set(s.id, s.resumeKey ? maxAppsForTier(s.activityTier) : 0);
  }
  // Ensure designated showcase & @oh.dev demo students have rich realistic histories
  // while leaving plenty of eligible open drives available to apply to live.
  studentTargets.set(students[0].id, 6); // Aarav Sharma (highly active)
  studentTargets.set(students[1].id, 3); // Meera Nair (pending CGPA)
  studentTargets.set(students[2].id, 4); // Karthik Reddy (approved CGPA)
  studentTargets.set(students[3].id, 2); // Divya Krishnan (rejected CGPA)
  studentTargets.set(students[4].id, 1); // Rohit Patel (limited eligibility)
  studentTargets.set(students[5].id, 4); // Asha Rao (asha@oh.dev — CSE 8.70)
  studentTargets.set(students[6].id, 2); // Ben Thomas (ben@oh.dev — ECE 7.10, 1 backlog)
  studentTargets.set(students[7].id, 2); // Chitra Nair (chitra@oh.dev — CSE 6.40)

  function targetCountForDrive(d: DemoDrive): number {
    switch (d.popularity) {
      case 'high':
        return rng.int(28, 42);
      case 'medium':
        return rng.int(14, 24);
      case 'niche':
        return rng.int(6, 14);
      case 'new':
        return rng.int(0, 3);
    }
  }

  function pickPreferences(drive: DemoDrive): {
    firstId: string | null;
    firstTitle: string | null;
    secondId: string | null;
    secondTitle: string | null;
  } {
    if (drive.preferenceMode === 'none' || drive.profiles.length === 0) {
      return { firstId: null, firstTitle: null, secondId: null, secondTitle: null };
    }
    const shuffled = rng.shuffle(drive.profiles);
    if (drive.preferenceMode === 'single') {
      return {
        firstId: shuffled[0].id,
        firstTitle: shuffled[0].title,
        secondId: null,
        secondTitle: null,
      };
    }
    return {
      firstId: shuffled[0].id,
      firstTitle: shuffled[0].title,
      secondId: shuffled[1].id,
      secondTitle: shuffled[1].title,
    };
  }

  function buildEventChain(
    drive: DemoDrive,
    student: DemoStudent,
    finalStatus: Status,
    isAdminOverride: boolean,
    overrideNote?: string
  ): { events: DemoApplicationEvent[]; createdOffsetHours: number; updatedOffsetHours: number } {
    const driveCreatedHours = drive.createdAtOffsetDays * 24;
    const deadlineHours = drive.deadlineOffsetDays * 24;
    // Reserve at least 12 hours before `now()` for multi-step status transitions
    // and ensure every application strictly follows `job.created_at`.
    const upperApplyHours = Math.max(driveCreatedHours + 2, Math.min(-18, deadlineHours - 6));
    const minApplyHours = Math.max(driveCreatedHours + 1, Math.min(upperApplyHours - 2, driveCreatedHours + 12));
    const applyHours =
      upperApplyHours > minApplyHours
        ? rng.int(Math.floor(minApplyHours), Math.floor(upperApplyHours))
        : Math.floor(minApplyHours);

    const events: DemoApplicationEvent[] = [
      {
        fromStatus: null,
        toStatus: 'applied',
        actorId: isAdminOverride ? admin.id : student.id,
        isOverride: isAdminOverride,
        note: isAdminOverride ? `Admin override: ${overrideNote}` : 'Student applied',
        atOffsetHours: applyHours,
      },
    ];

    const stepCount =
      finalStatus === 'applied'
        ? 0
        : finalStatus === 'shortlisted' || finalStatus === 'withdrawn'
          ? 1
          : finalStatus === 'interview'
            ? 2
            : finalStatus === 'selected'
              ? 3
              : 0; // rejected handled below

    let curHours = applyHours;
    const nextTimestamp = (remainingAfterThis: number) => {
      const latestAllowed = -1 - remainingAfterThis * 2;
      const maxJump = Math.max(2, Math.min(48, latestAllowed - curHours));
      const minJump = Math.min(maxJump, 6);
      curHours = curHours + (maxJump > minJump ? rng.int(minJump, maxJump) : maxJump);
      return curHours;
    };

    if (finalStatus === 'withdrawn') {
      const maxWithdrawHours = Math.min(-2, deadlineHours - 2);
      const wHours = Math.max(applyHours + 2, Math.min(maxWithdrawHours, applyHours + rng.int(6, 36)));
      events.push({
        fromStatus: 'applied',
        toStatus: 'withdrawn',
        actorId: student.id,
        isOverride: false,
        note: 'Withdrawn by student',
        atOffsetHours: wHours,
      });
      curHours = wHours;
    } else if (finalStatus === 'rejected') {
      const rejectStage = rng.next();
      if (rejectStage < 0.45) {
        events.push({
          fromStatus: 'applied',
          toStatus: 'rejected',
          actorId: drive.createdByRecruiterId,
          isOverride: false,
          note: 'Not shortlisted after screening assessment',
          atOffsetHours: nextTimestamp(0),
        });
      } else if (rejectStage < 0.75) {
        events.push({
          fromStatus: 'applied',
          toStatus: 'shortlisted',
          actorId: drive.createdByRecruiterId,
          isOverride: false,
          note: 'Shortlisted for assessment round',
          atOffsetHours: nextTimestamp(1),
        });
        events.push({
          fromStatus: 'shortlisted',
          toStatus: 'rejected',
          actorId: drive.createdByRecruiterId,
          isOverride: false,
          note: 'Did not clear technical screening cutoff',
          atOffsetHours: nextTimestamp(0),
        });
      } else {
        events.push({
          fromStatus: 'applied',
          toStatus: 'shortlisted',
          actorId: drive.createdByRecruiterId,
          isOverride: false,
          note: 'Shortlisted for technical interviews',
          atOffsetHours: nextTimestamp(2),
        });
        events.push({
          fromStatus: 'shortlisted',
          toStatus: 'interview',
          actorId: drive.createdByRecruiterId,
          isOverride: false,
          note: 'Invited to technical interview panel',
          atOffsetHours: nextTimestamp(1),
        });
        events.push({
          fromStatus: 'interview',
          toStatus: 'rejected',
          actorId: drive.createdByRecruiterId,
          isOverride: false,
          note: 'Not selected after final interview panel',
          atOffsetHours: nextTimestamp(0),
        });
      }
    } else if (stepCount === 1 && finalStatus === 'shortlisted') {
      events.push({
        fromStatus: 'applied',
        toStatus: 'shortlisted',
        actorId: drive.createdByRecruiterId,
        isOverride: false,
        note: 'Shortlisted after initial screening',
        atOffsetHours: nextTimestamp(0),
      });
    } else if (finalStatus === 'interview') {
      events.push({
        fromStatus: 'applied',
        toStatus: 'shortlisted',
        actorId: drive.createdByRecruiterId,
        isOverride: false,
        note: 'Shortlisted for technical evaluation',
        atOffsetHours: nextTimestamp(1),
      });
      events.push({
        fromStatus: 'shortlisted',
        toStatus: 'interview',
        actorId: drive.createdByRecruiterId,
        isOverride: false,
        note: 'Scheduled for technical & HR interview panel',
        atOffsetHours: nextTimestamp(0),
      });
    } else if (finalStatus === 'selected') {
      events.push({
        fromStatus: 'applied',
        toStatus: 'shortlisted',
        actorId: drive.createdByRecruiterId,
        isOverride: false,
        note: 'Cleared online assessment',
        atOffsetHours: nextTimestamp(2),
      });
      events.push({
        fromStatus: 'shortlisted',
        toStatus: 'interview',
        actorId: drive.createdByRecruiterId,
        isOverride: false,
        note: 'Advanced to final interview panel',
        atOffsetHours: nextTimestamp(1),
      });
      events.push({
        fromStatus: 'interview',
        toStatus: 'selected',
        actorId: drive.createdByRecruiterId,
        isOverride: false,
        note: 'Offer extended following final panel review',
        atOffsetHours: nextTimestamp(0),
      });
    }

    return {
      events,
      createdOffsetHours: applyHours,
      updatedOffsetHours: curHours,
    };
  }

  function pickStatusForDrive(drive: DemoDrive): Status {
    if (!drive.isOpen) {
      // Completed/closed drives have finalized outcomes mostly (selected/rejected/withdrawn/interview)
      return rng.weightedPick<Status>([
        { item: 'rejected', weight: 58 },
        { item: 'selected', weight: 17 },
        { item: 'withdrawn', weight: 10 },
        { item: 'interview', weight: 10 },
        { item: 'shortlisted', weight: 5 },
      ]);
    }
    if (drive.popularity === 'new') {
      return 'applied';
    }
    return rng.weightedPick<Status>([
      { item: 'applied', weight: 46 },
      { item: 'shortlisted', weight: 22 },
      { item: 'interview', weight: 13 },
      { item: 'rejected', weight: 9 },
      { item: 'selected', weight: 5 },
      { item: 'withdrawn', weight: 5 },
    ]);
  }

  // Generate applications drive-by-drive with eligibility verification
  for (const drive of drives) {
    const quota = targetCountForDrive(drive);
    if (quota === 0) continue;

    // Eligible candidates with resume & remaining app budget (preferring cohort match: 2026 for placements, 2027/2026 for internships)
    const eligibleStudents = rng.shuffle(
      students.filter((s) => {
        if (!s.resumeKey) return false;
        const cur = studentAppCounts.get(s.id) ?? 0;
        const cap = studentTargets.get(s.id) ?? 0;
        if (cur >= cap) return false;
        const verdict = evaluateEligibility(
          { branch: s.branch, cgpa: s.verifiedCgpa, backlogs: s.backlogs },
          {
            min_cgpa: drive.minCgpa,
            max_backlogs: drive.maxBacklogs,
            allowed_branches: drive.allowedBranches,
          }
        );
        return verdict.eligible;
      })
    );

    // Ensure Aarav Sharma (students[0]) appears prominently in top drives including Campus Engineering Drive 2026
    const ordered = [...eligibleStudents];
    const aaravIdx = ordered.findIndex((s) => s.id === students[0].id);
    if (aaravIdx > 0 && (drive.popularity === 'high' || !drive.isOpen)) {
      const [aarav] = ordered.splice(aaravIdx, 1);
      ordered.unshift(aarav);
    }

    let added = 0;
    for (const stu of ordered) {
      if (added >= quota) break;
      const pairKey = `${drive.id}:${stu.id}`;
      if (appliedPairs.has(pairKey)) continue;

      const status =
        stu.id === students[0].id && !drive.isOpen && (studentAppCounts.get(stu.id) ?? 0) === 0
          ? 'selected'
          : pickStatusForDrive(drive);

      const prefs = pickPreferences(drive);
      const chain = buildEventChain(drive, stu, status, false);
      const appId = deterministicUuid(`app:${drive.id}:${stu.id}`);

      appliedPairs.add(pairKey);
      studentAppCounts.set(stu.id, (studentAppCounts.get(stu.id) ?? 0) + 1);
      added++;

      applications.push({
        id: appId,
        jobId: drive.id,
        studentId: stu.id,
        status,
        resumeKey: stu.resumeKey,
        cgpaSnapshot: stu.verifiedCgpa,
        firstPreferenceProfileId: prefs.firstId,
        firstPreferenceTitleSnapshot: prefs.firstTitle,
        secondPreferenceProfileId: prefs.secondId,
        secondPreferenceTitleSnapshot: prefs.secondTitle,
        createdAtOffsetHours: chain.createdOffsetHours,
        updatedAtOffsetHours: chain.updatedOffsetHours,
        events: chain.events,
      });
    }
  }

  // Add 12 realistic Admin Override applications (bypassing CGPA/branch/deadline with mandatory audit notes!)
  const overrideCandidates = students.filter((s) => s.resumeKey && (studentAppCounts.get(s.id) ?? 0) < 5);
  let overridesAdded = 0;
  for (let dIdx = 0; dIdx < drives.length && overridesAdded < 12; dIdx++) {
    const drive = drives[dIdx];
    const ineligibleStu = overrideCandidates.find((s) => {
      const pairKey = `${drive.id}:${s.id}`;
      if (appliedPairs.has(pairKey)) return false;
      const verdict = evaluateEligibility(
        { branch: s.branch, cgpa: s.verifiedCgpa, backlogs: s.backlogs },
        {
          min_cgpa: drive.minCgpa,
          max_backlogs: drive.maxBacklogs,
          allowed_branches: drive.allowedBranches,
        }
      );
      return !verdict.eligible;
    });
    if (!ineligibleStu) continue;

    const pairKey = `${drive.id}:${ineligibleStu.id}`;
    appliedPairs.add(pairKey);
    studentAppCounts.set(ineligibleStu.id, (studentAppCounts.get(ineligibleStu.id) ?? 0) + 1);

    const status: Status = overridesAdded % 3 === 0 ? 'shortlisted' : 'applied';
    const prefs = pickPreferences(drive);
    const note = ADMIN_OVERRIDE_NOTES[overridesAdded % ADMIN_OVERRIDE_NOTES.length];
    const chain = buildEventChain(drive, ineligibleStu, status, true, note);

    applications.push({
      id: deterministicUuid(`app-override:${drive.id}:${ineligibleStu.id}`),
      jobId: drive.id,
      studentId: ineligibleStu.id,
      status,
      resumeKey: ineligibleStu.resumeKey,
      cgpaSnapshot: ineligibleStu.verifiedCgpa,
      firstPreferenceProfileId: prefs.firstId,
      firstPreferenceTitleSnapshot: prefs.firstTitle,
      secondPreferenceProfileId: prefs.secondId,
      secondPreferenceTitleSnapshot: prefs.secondTitle,
      createdAtOffsetHours: chain.createdOffsetHours,
      updatedAtOffsetHours: chain.updatedOffsetHours,
      events: chain.events,
    });
    overridesAdded++;
  }

  return {
    admin,
    companies,
    recruiters,
    students,
    drives,
    applications,
    cgpaRequests,
  };
}
