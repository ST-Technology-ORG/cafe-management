import { ReactNode } from 'react';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import { copy } from './ui';

/** The link a new person chooses their password with. It is shown only once. */
export default function SetupLink({ title, email, setupLink, emailed, onClose, children }: { title: string; email: string; setupLink: string; emailed: boolean; onClose: () => void; children?: ReactNode }) {
    return (
        <Modal isOpen onClose={onClose} title={title} size="md" theme="light">
            <p className="text-sm">{emailed ? `We emailed ${email} a link to choose a password.` : `No email was sent. Send this link to ${email} yourself.`} It works once, for 3 days. Anyone with the link can open the account, so send it only to them.</p>
            <p className="my-4 break-all rounded-lg bg-[#f5f7f9] p-3 font-mono text-[13px]">{setupLink}</p>
            <div className="flex flex-wrap items-center justify-end gap-3">
                {children}
                <Button size="sm" variant="outline" onClick={() => void copy(setupLink)}>Copy link</Button>
                <Button size="sm" onClick={onClose}>Done</Button>
            </div>
        </Modal>
    );
}
