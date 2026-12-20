import fs from 'fs';
import path from 'path';
import { filePathFor } from '../../services/storage';

function escapePdfText(text: string): string {
  // Restrict to safe printable ASCII for compact, universally renderable Helvetica PDF streams.
  return text
    .replace(/₹/g, 'INR ')
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapLine(line: string, maxChars = 84): string[] {
  if (line.length <= maxChars) return [line];
  const words = line.split(/\s+/);
  const out: string[] = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxChars) {
      current += ' ' + w;
    } else {
      out.push(current);
      current = w;
    }
  }
  if (current) out.push(current);
  return out;
}

/**
 * Generates a compact, structurally valid single-page %PDF-1.4 document with
 * clean xref table and standard Helvetica / Helvetica-Bold fonts.
 */
export function buildCompactPdf(title: string, subtitle: string, lines: string[]): Buffer {
  const streamLines: string[] = [];
  streamLines.push('BT');
  streamLines.push('/F2 15 Tf');
  streamLines.push('50 760 Td');
  streamLines.push(`(${escapePdfText(title)}) Tj`);
  streamLines.push('/F1 10 Tf');
  streamLines.push('0 -18 Td');
  streamLines.push(`(${escapePdfText(subtitle)}) Tj`);
  streamLines.push('0 -10 Td');
  streamLines.push('(------------------------------------------------------------------------------------) Tj');

  let yOffset = 716;
  const bodyLines: string[] = [];
  for (const raw of lines) {
    if (raw === '') {
      bodyLines.push('');
    } else {
      bodyLines.push(...wrapLine(raw, 86));
    }
  }

  for (const line of bodyLines) {
    if (yOffset < 64) break;
    streamLines.push('0 -14 Td');
    if (line.length > 0) {
      streamLines.push(`(${escapePdfText(line)}) Tj`);
    }
    yOffset -= 14;
  }

  streamLines.push('ET');
  const content = streamLines.join('\n') + '\n';
  const contentLen = Buffer.byteLength(content, 'utf8');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${contentLen} >>\nstream\n${content}endstream\nendobj\n`,
  ];

  const chunks: string[] = ['%PDF-1.4\n'];
  const offsets: number[] = [0];
  let byteOffset = Buffer.byteLength(chunks[0], 'utf8');

  for (const obj of objects) {
    offsets.push(byteOffset);
    chunks.push(obj);
    byteOffset += Buffer.byteLength(obj, 'utf8');
  }

  const xrefOffset = byteOffset;
  chunks.push(`xref\n0 ${objects.length + 1}\n`);
  chunks.push('0000000000 65535 f \n');
  for (let i = 1; i <= objects.length; i++) {
    chunks.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  chunks.push(
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  return Buffer.from(chunks.join(''), 'utf8');
}

/**
 * Writes a synthetic PDF to the local storage path for `key` idempotently
 * (never overwrites an already-materialized file).
 */
export function ensureDemoPdfFile(key: string, pdfBytes: Buffer): void {
  const target = filePathFor(key);
  if (fs.existsSync(target)) return;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, pdfBytes);
}

const BRANCH_SKILLS: Record<string, { skills: string; project: string }> = {
  CSE: {
    skills: 'TypeScript, Node.js, PostgreSQL, C++, Docker, Data Structures & Algorithms',
    project: 'Distributed Job Queue & Telemetry Service with Idempotent Workers',
  },
  IT: {
    skills: 'Java, Spring Boot, React, REST APIs, SQL, Cloud Networking, Git',
    project: 'Campus Lab Reservation & Asset Tracking Portal',
  },
  ISE: {
    skills: 'Python, FastAPI, React, PostgreSQL, Redis, System Design, Linux',
    project: 'Role-Based Document Verification & Audit Workflow Engine',
  },
  DS: {
    skills: 'Python, Pandas, Scikit-learn, SQL, PyTorch, Feature Engineering, Visualization',
    project: 'Time-Series Demand Forecasting & Anomaly Detection Pipeline',
  },
  ECE: {
    skills: 'C, Embedded C++, RTOS, Verilog, ARM Cortex-M, SPI/I2C/CAN, Signal Processing',
    project: 'Low-Power Sensor Telemetry Node with DMA & Fault Recovery',
  },
  EEE: {
    skills: 'MATLAB/Simulink, Power Electronics, PLC Automation, Embedded C, PCB Design',
    project: 'Smart Microgrid Load Balancing & Inverter Diagnostics Controller',
  },
  ME: {
    skills: 'SolidWorks, ANSYS FEA, CAD/CAM, Mechatronics, Python, Lean Manufacturing',
    project: 'Autonomous Guided Cart Chassis & Thermal Dissipation Analysis',
  },
  CPS: {
    skills: 'C++, ROS2, Embedded Linux, MQTT, Control Systems, Edge Computer Vision',
    project: 'Closed-Loop Industrial Conveyor Inspection & Telemetry Prototype',
  },
};

export function generateResumePdf(opts: {
  name: string;
  registrationNumber: string;
  branch: string;
  graduationYear: number;
  cgpa: number;
  backlogs: number;
}): Buffer {
  const info = BRANCH_SKILLS[opts.branch] ?? BRANCH_SKILLS.CSE;
  return buildCompactPdf(
    opts.name,
    `Fictional Demonstration Resume | Reg No: ${opts.registrationNumber} | ${opts.branch} (${opts.graduationYear})`,
    [
      'NOTICE: Synthetic demonstration resume generated for OpportunityHub portfolio testing.',
      '',
      'EDUCATION',
      `B.Tech in ${opts.branch} — Demonstration Institute of Engineering & Technology`,
      `Expected Graduation: ${opts.graduationYear} | Verified CGPA: ${opts.cgpa.toFixed(2)} / 10.00 | Active Backlogs: ${opts.backlogs}`,
      '',
      'TECHNICAL SKILLS',
      info.skills,
      '',
      'ACADEMIC PROJECT',
      info.project,
      '- Designed modular architecture with automated unit tests and reproducible local setup.',
      '- Documented API contracts, failure modes, and benchmark latency measurements.',
      '',
      'COURSEWORK & ACTIVITIES',
      '- Operating Systems, Database Management Systems, Computer Networks, Software Engineering',
      '- Member, Campus Technical Society & Open-Source Study Group',
    ]
  );
}

export function generateJdPdf(opts: {
  companyName: string;
  title: string;
  type: 'placement' | 'internship';
  description: string;
  minCgpa: number;
  maxBacklogs: number;
  allowedBranches: string[];
  profiles: Array<{ title: string; compensation: string | null; description: string }>;
  rounds: Array<{ name: string; details: string }>;
}): Buffer {
  const lines: string[] = [
    'NOTICE: Fictional demonstration job description generated for OpportunityHub.',
    '',
    'DRIVE OVERVIEW',
    opts.description,
    '',
    'ELIGIBILITY CRITERIA',
    `Minimum CGPA: ${opts.minCgpa.toFixed(2)} | Max Active Backlogs: ${opts.maxBacklogs}`,
    `Eligible Branches: ${opts.allowedBranches.length ? opts.allowedBranches.join(', ') : 'All Engineering Branches'}`,
    '',
    'JOB PROFILES & COMPENSATION',
  ];

  for (const p of opts.profiles) {
    lines.push(`- ${p.title} (${p.compensation ?? 'Compensation undisclosed'}): ${p.description}`);
  }

  if (opts.rounds.length > 0) {
    lines.push('', 'SELECTION PROCESS');
    opts.rounds.forEach((r, idx) => {
      lines.push(`${idx + 1}. ${r.name}${r.details ? ` — ${r.details}` : ''}`);
    });
  }

  return buildCompactPdf(
    `${opts.companyName} — ${opts.title}`,
    `Campus ${opts.type === 'placement' ? 'Full-Time Placement' : 'Internship'} Drive | Fictional Demonstration JD`,
    lines
  );
}

export function generateCgpaSupportingPdf(opts: {
  studentName: string;
  registrationNumber: string;
  branch: string;
  previousCgpa: number;
  requestedCgpa: number;
  reason: string;
}): Buffer {
  return buildCompactPdf(
    'PROVISIONAL GRADE SUMMARY (FICTIONAL DEMO DOCUMENT)',
    'FICTIONAL DEMONSTRATION DOCUMENT — NOT AN OFFICIAL UNIVERSITY TRANSCRIPT',
    [
      'WARNING: Synthetic sample document generated solely to test private CGPA verification',
      'uploads and access controls inside OpportunityHub.',
      '',
      `Student Name: ${opts.studentName}`,
      `Registration Number: ${opts.registrationNumber}`,
      `Department / Branch: ${opts.branch}`,
      '',
      `Prior Recorded CGPA: ${opts.previousCgpa.toFixed(2)}`,
      `Reported Updated CGPA: ${opts.requestedCgpa.toFixed(2)}`,
      '',
      'STATED REASON FOR ACADEMIC RECORD UPDATE',
      opts.reason,
      '',
      'Submitted for placement administrator verification inside OpportunityHub.',
    ]
  );
}
