'use client';

import { FormEvent, useState } from 'react';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import Modal from '@/components/ui/Modal';
import { errorMessage } from '@/lib/api/operations-service';
import { PaymentQr, paymentService } from '@/lib/api/payment-service';
import PayQr from './PayQr';

/** A QR for any amount, for example when guests split a bill. */
export default function CustomQr({ branchId, onClose }: { branchId: string; onClose: () => void }) {
    const [amount, setAmount] = useState('');
    const [remark, setRemark] = useState('');
    const [payment, setPayment] = useState<PaymentQr | null>(null);
    const [error, setError] = useState('');

    const make = async (event: FormEvent) => {
        event.preventDefault();
        setError('');
        setPayment(null);
        try {
            setPayment(await paymentService.customQr(branchId, Number(amount), remark));
        } catch (reason) {
            setError(errorMessage(reason, 'Could not make the QR'));
        }
    };

    return (
        <Modal isOpen onClose={onClose} title="QR for any amount" theme="light" size="sm" fullContent>
            <div className="max-h-[75vh] space-y-4 overflow-y-auto p-5 text-[#111727]">
                <form onSubmit={make} className="space-y-4">
                    <Input label="Amount (Rs.)" type="number" min="0.01" step="0.01" required floatingLabel={false} value={amount} onChange={(event) => { setAmount(event.target.value); setPayment(null); }} />
                    <Input label="Remark (optional)" maxLength={25} floatingLabel={false} placeholder="Table 4, half of the bill" value={remark} onChange={(event) => { setRemark(event.target.value); setPayment(null); }} />
                    {error && <p role="alert" className="text-sm text-[#b42336]">{error}</p>}
                    <Button type="submit" fullWidth>Show QR</Button>
                </form>
                {payment && (
                    <>
                        <PayQr payment={payment} />
                        <p className="text-sm text-[#5b6472]">This does not mark any order as paid. Take the payment on the bill once the money arrives.</p>
                    </>
                )}
            </div>
        </Modal>
    );
}
