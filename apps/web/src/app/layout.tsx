import type { Metadata } from 'next';
import './globals.css';
import { siteConfig } from '../config/site';
import { AcademicProvider } from '../contexts/AcademicContext';
import { AuthProvider } from '../contexts/AuthContext';
import { ParentChildProvider } from '../contexts/ParentChildContext';

export const metadata: Metadata = {
  title: {
    default: `${siteConfig.name} | U.P. Board (Classes 1–12)`,
    template: `%s | ${siteConfig.shortName}`,
  },
  description: siteConfig.description,
  keywords: [
    'Samudri Devi Inter College Usasa Ballia',
    'SDIC USASA',
    'UP Board School Ballia',
    'Inter College Sikandarpur Road Ballia',
    'Class 1 to 12 UP Board School',
    'Science Arts Commerce Streams UP Board',
    'U.P. Madhyamik Shiksha Parishad Ballia',
  ],
  icons: {
    icon: '/logo/samudri_logo.png',
    shortcut: '/logo/samudri_logo.png',
    apple: '/logo/samudri_logo.png',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="scroll-smooth" data-scroll-behavior="smooth">
      <body className="min-h-screen flex flex-col font-sans bg-slate-50 text-slate-900">
        <AuthProvider>
          <AcademicProvider>
            <ParentChildProvider>
              {children}
            </ParentChildProvider>
          </AcademicProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
