"""Headless smoke test of the LOCAL dashboard only (never contacts TRM)."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import tempfile, zipfile
root=Path(__file__).resolve().parent.parent
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1360,'height':900})
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto((root/'index.html').as_uri())
    page.locator('#demo').click()
    assert page.locator('#mTarget').inner_text()=='£125.00'
    assert page.locator('#matchStatus').inner_text()=='2 / 2 exact'
    assert page.locator('#submit').is_disabled()
    assert page.locator('#exportAudit').is_enabled()
    page.screenshot(path='/tmp/tia-dashboard.png',full_page=True)
    with page.expect_download() as d:
        page.locator('#exportAudit').click()
    assert d.value.suggested_filename.endswith('.csv')
    # Native Excel-reader fixture. XML contains a numeric cached amount.
    with tempfile.TemporaryDirectory() as td:
        path=Path(td)/'payment.xlsx'
        with zipfile.ZipFile(path,'w',zipfile.ZIP_DEFLATED) as z:
            z.writestr('xl/workbook.xml','<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Payments" r:id="rId1"/></sheets></workbook>')
            z.writestr('xl/_rels/workbook.xml.rels','<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>')
            z.writestr('xl/worksheets/sheet1.xml','<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Sample Pmt 1</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>PROFILE #</t></is></c><c r="B2" t="inlineStr"><is><t>TOTAL COST</t></is></c></row><row r="3"><c r="A3"><v>123456</v></c><c r="B3"><v>136.00</v></c></row></sheetData></worksheet>')
        page.locator('#file').set_input_files(str(path))
        page.wait_for_function("document.querySelector('#importStatus').textContent.includes('1 payment rows')")
        assert page.locator('#reference').input_value()=='Sample Pmt 1'
        page.locator('#supplier').fill('Sample Supplier')
        page.locator('#currency').select_option('GBP')
        page.locator('#bankDescription').fill('BANK SAMPLE £136.00')
        page.locator('#chargesDescription').fill('')
        page.locator('#extractAmounts').click()
        assert page.locator('#bankDebit').input_value()=='136.00'
        page.locator('#calculate').click()
        assert page.locator('#mTarget').inner_text()=='£136.00'
        page.locator('.fallback summary').click()
        page.locator('#closingPaste').fill('FOLDER\tAMOUNT\tREFERENCE\n123456\t136.00\tA\n123456\t40.00\tB\n123456\t96.00\tC')
        page.locator('#matchManual').click()
        assert page.locator('#matchStatus').inner_text()=='0 / 1 exact'
        page.get_by_role('button',name='Use combination 1').click()
        assert page.locator('#matchStatus').inner_text()=='1 / 1 exact'
        assert page.locator('#submit').is_disabled()
    assert not errors, errors
    browser.close()
print('PASS: local dashboard, example, CSV export, XLSX import, amount extraction, manual ambiguity resolution.')
