import { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';

interface AuthCardProps {
    title: string;
    intro: string;
    error?: string;
    children?: ReactNode;
}

/** The signed-out card around the password pages, with a way back to sign in. */
export default function AuthCard({ title, intro, error, children }: AuthCardProps) {
    return (
        <div className="app-shell flex min-h-screen items-center justify-center p-4">
            <div className="w-full max-w-sm">
                <div className="panel p-7">
                    <div className="mb-6">
                        <Image src="/logo.png" alt="ST Technology, your end-to-end IT partner" width={599} height={339} priority className="mx-auto mb-7 h-auto w-44" />
                        <h1 className="text-2xl font-bold">{title}</h1>
                        <p role="status" className="mt-1 text-sm text-[#5b6472]">{intro}</p>
                    </div>
                    {error && (
                        <div role="alert" className="mb-5 rounded-lg bg-[#fde0e3] p-3 text-sm text-[#9b1c2c]">
                            {error}
                        </div>
                    )}
                    {children}
                    <p className="mt-6 border-t border-[#e5e8ec] pt-5 text-center text-sm text-[#5b6472]">
                        <Link href="/login" className="font-semibold text-brand-600">Back to sign in</Link>
                    </p>
                </div>
            </div>
        </div>
    );
}
