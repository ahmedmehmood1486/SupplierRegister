/* ==========================================================
   SPMS TRM CLOSING
   ALWAYS VISIBLE ACTUAL CLOSING BUTTON
   ========================================================== */

(function () {

    "use strict";

    function updateClosingButton() {

        const container =
            document.getElementById("clBatchRows");

        if (!container) return;

        if (!container.querySelector("#clDetailRefresh")) {
            return;
        }

        let panel =
            document.getElementById("spmsClosingActionPanel");

        if (!panel) {

            panel = document.createElement("div");

            panel.id = "spmsClosingActionPanel";

            panel.style.cssText = `
                background: #ffffff;
                border: 1px solid #d1d5db;
                border-radius: 12px;
                padding: 20px;
                margin: 20px 0;
                box-shadow: 0 3px 10px rgba(0,0,0,0.08);
            `;

            panel.innerHTML = `

                <h3 style="
                    margin:0 0 15px;
                    color:#111827;
                    font-size:20px;
                ">
                    Closing Actions
                </h3>

                <div id="spmsClosingActionStatus"
                     role="status"
                     style="
                        padding:12px;
                        margin-bottom:15px;
                        border-radius:8px;
                        font-size:14px;
                        font-weight:600;
                     ">
                </div>

                <div id="spmsClosingButtons"
                     style="
                        display:flex;
                        gap:12px;
                        flex-wrap:wrap;
                     ">
                </div>

            `;

            const message =
                container.querySelector("#clDetailMessage");

            if (message) {
                message.after(panel);
            } else {
                container.prepend(panel);
            }

        }

        const status =
            panel.querySelector("#spmsClosingActionStatus");

        const buttons =
            panel.querySelector("#spmsClosingButtons");

        const originals = Array.from(
            container.querySelectorAll(
                'button[id^="clLiveApprove"]'
            )
        );

        const scanButton =
            document.getElementById("clRequestScan");

        const signature = JSON.stringify(
            originals.map(button => [
                button.id,
                button.disabled,
                button.textContent
            ])
        ) + "|" + Boolean(scanButton)
          + "|" + Boolean(scanButton?.disabled);

        if (panel.dataset.signature === signature) {
            return;
        }

        panel.dataset.signature = signature;

        buttons.replaceChildren();

        if (originals.length > 0) {

            const available = originals.filter(
                button => !button.disabled
            );

            status.style.background = available.length
                ? "#dcfce7"
                : "#fef3c7";

            status.style.color = available.length
                ? "#166534"
                : "#92400e";

            status.textContent = available.length
                ? available.length +
                  " closing group(s) ready for authorization."
                : "Save or discard pending changes before posting.";

            originals.forEach((original, index) => {

                const button =
                    document.createElement("button");

                button.type = "button";

                button.textContent =
                    "✓ Reviewed – Proceed with Actual Closing" +
                    (originals.length > 1
                        ? " · Group " + (index + 1)
                        : "");

                button.style.cssText = `
                    background:#15803d;
                    color:#ffffff;
                    border:none;
                    border-radius:8px;
                    padding:15px 24px;
                    font-size:15px;
                    font-weight:700;
                    cursor:pointer;
                `;

                button.disabled = original.disabled;

                if (button.disabled) {
                    button.style.opacity = "0.55";
                    button.style.cursor = "not-allowed";
                }

                button.onclick = function () {

                    if (
                        !original.isConnected ||
                        original.disabled
                    ) {
                        return;
                    }

                    // Use the existing verified posting workflow.
                    original.click();

                };

                buttons.appendChild(button);

            });

        } else {

            status.style.background = "#fef3c7";
            status.style.color = "#92400e";

            status.textContent =
                "Actual closing is currently unavailable. " +
                "Check the scan results, posting settings " +
                "and existing closing jobs below.";

            const blockedButton =
                document.createElement("button");

            blockedButton.type = "button";

            blockedButton.textContent =
                "Reviewed – Proceed with Actual Closing";

            blockedButton.disabled = true;

            blockedButton.style.cssText = `
                background:#15803d;
                color:#ffffff;
                border:none;
                border-radius:8px;
                padding:15px 24px;
                font-size:15px;
                font-weight:700;
                opacity:0.55;
                cursor:not-allowed;
            `;

            buttons.appendChild(blockedButton);

            if (scanButton) {

                const scan =
                    document.createElement("button");

                scan.type = "button";

                scan.textContent = "Request TRM Scan";

                scan.disabled = scanButton.disabled;

                scan.style.cssText = `
                    background:#2563eb;
                    color:white;
                    border:none;
                    border-radius:8px;
                    padding:15px 24px;
                    font-weight:700;
                    cursor:pointer;
                `;

                scan.onclick = function () {

                    if (
                        scanButton.isConnected &&
                        !scanButton.disabled
                    ) {
                        scanButton.click();
                    }

                };

                buttons.appendChild(scan);

            }

        }

    }

    function initializeClosingActions() {

        const observer = new MutationObserver(() => {

            updateClosingButton();

        });

        observer.observe(document.body, {

            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["disabled"]

        });

        updateClosingButton();

        console.log(
            "SPMS Closing Action Panel initialized."
        );

    }

    if (document.readyState === "loading") {

        document.addEventListener(
            "DOMContentLoaded",
            initializeClosingActions
        );

    } else {

        initializeClosingActions();

    }

})();
