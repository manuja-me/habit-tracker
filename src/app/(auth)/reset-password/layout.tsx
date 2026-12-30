import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Set new password',
};

export default function ResetPasswordLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
