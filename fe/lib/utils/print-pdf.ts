/** Opens the print dialog for a PDF without leaving the page. */
export function printPdf(blob: Blob) {
    const url = URL.createObjectURL(blob);
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    frame.src = url;
    frame.onload = () => {
        try {
            frame.contentWindow?.focus();
            frame.contentWindow?.print();
        } catch {
            // Some browsers keep their PDF viewer out of reach: show the PDF in a tab, or save it if tabs are blocked.
            if (window.open(url, '_blank')) return;
            const link = document.createElement('a');
            link.href = url;
            link.download = 'print.pdf';
            link.click();
        }
    };
    document.body.appendChild(frame);
    // Long enough to finish with the dialog; the browser still needs the file while it is open.
    setTimeout(() => {
        frame.remove();
        URL.revokeObjectURL(url);
    }, 120_000);
}
