"""Browser integration test. No real FGO data, no external network."""
import base64, functools, hashlib, http.server, json, os, pathlib, re, struct, threading, zlib
from playwright.sync_api import sync_playwright, expect
ROOT=pathlib.Path(__file__).resolve().parents[1]
# Synthetic Japanese label, rendered once so browser CI needs no CJK font.
ITEM_LABEL_PNG=(
    'iVBORw0KGgoAAAANSUhEUgAAAHgAAAAYBAMAAADDviS7AAAAElBMVEUmIRsmIRsmIRsmIRsmIRsmIRtRukivAAAABX'
    'RSTlMDYfT7nc1q4IQAAAIhSURBVDjLjVRBdqswDJQdH8AheA8k3gdo99CIfaH4/lf5kmxDaPLfqxYKMTP2aCQD8NdQ'
    '9vgQf3R1AJ2q9+QNZlr5cYOgKStEHP9PVufz+VJT4tPMvJFNoFg5LwBhi8jJO7q8PB/JCqcbruYboAFYED0iZ+F6gt'
    'evsucn2c5CJq8AV1D0cuIXU+jm0guGFBcs+4U8EXwndxtZh5GW9coYv1UjZaL8uUOEb2S1CpmPmGbQtOztQbbCx4Jn'
    '8jfcBlFhMpkgdyETQf1Ycd5VYnZ0m+0+SatUYNn0Ut/NithJDUOWrefUjjlKjUELToCaH1VPxgypVVBQUuR2I5uyl1'
    'xI8ifpf/RcgGMnTQ1mzKP3EC1f0qDJRt8i2ZAXSwR1La800e2nqfrKCxCJTSZfrwNXJMV+tPRk2hfyc/jEk2Q6Sz2T'
    'NmtsyXg3bOMZfjiRTkwRJcs4RNnF2tl4titnqrJL44lIRTID9uG2UrMIigOlPofYPWh4gVrhkk8X3++6cwm0M3smfe'
    '5D6Jsr5ZVngshkdapZNae6eyHr2Yi93BLMQzJZVxGZZzaRp+pUXdrfZBVCmzpPgTyeIyjQXAcXH8nlwgQ//na+WEh1'
    'GarUZl0pL/eTviQm3ypDg0EEE959SXz4EPyn5ZOV3E9zh3STiVRHQhGHdJ9hmRrZUY7kWyUu5G8Yj26dTyulbXujn4'
    'IxOmIS+dKHDDFH7NvYP728i76Rpn8VeXelKtKkKwAAAABJRU5ErkJggg=='
)
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass

def png(variant=0,size=32):
    def chunk(t,d): return struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d)&0xffffffff)
    rows=b''.join(b'\0'+bytes(((x*7+y*3) if variant==0 else (x*3+y*7) if variant==1 else (x*7+y*3+11))%256 for x in range(size)) for y in range(size))
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',size,size,8,0,0,0,0))+chunk(b'IDAT',zlib.compress(rows))+chunk(b'IEND',b'')

def audit_image(page, filename):
    return page.get_by_role('region',name=filename,exact=True)

def audit_repair(page, card):
    card.get_by_role('button',name='修正',exact=True).click()
    return page.locator('#auditRepair')

server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(ROOT)))
threading.Thread(target=server.serve_forever,daemon=True).start()
origin=f'http://127.0.0.1:{server.server_port}'
try:
    with sync_playwright() as p:
        executable=os.environ.get('CHROMIUM_PATH')
        b=p.chromium.launch(headless=True,**({'executable_path':executable} if executable else {}))
        ctx=b.new_context(accept_downloads=True)
        requests=[]; errors=[]; ctx.on('request',lambda r: requests.append(r.url))
        page=ctx.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
        # Block all external connections by default. Mock only explicit probe URLs later.
        def intercept(route):
            u=route.request.url
            if u.startswith(origin+'/'): route.continue_()
            elif u=='https://api.atlasacademy.io/info': route.fulfill(status=200,headers={'access-control-allow-origin':'*','content-type':'application/json'},body='{"synthetic":true}')
            elif u=='https://static.atlasacademy.io/test.png': route.fulfill(status=200,headers={'access-control-allow-origin':'*','content-type':'image/png'},body=png())
            elif u=='https://static.atlasacademy.io/blocked.png': route.abort()
            else: route.abort()
        ctx.route('**/*',intercept)
        page.goto(origin+'/dist/lab.html')
        expect(page).to_have_title('FGOスキル素材計算')
        expect(page.locator('h1')).to_have_text('FGOスキル素材計算')
        # Use identical artificial image buffers; no reference data.
        image={'name':'synthetic.png','mimeType':'image/png','buffer':png()}
        page.locator('#imageA').set_input_files(image);page.locator('#imageB').set_input_files(image)
        page.locator('#compare').click();expect(page.locator('#hashresult')).to_contain_text('pHash距離: 0 / 63')
        page.locator('#cache').click();expect(page.locator('#cacheresult')).to_contain_text('特徴量のみ保存')
        page.reload();page.locator('#readcache').click();expect(page.locator('#cacheresult')).to_contain_text('"distance": 0')
        page.locator('#clearcache').click();expect(page.locator('#cacheresult')).to_contain_text('消去');page.locator('#readcache').click();expect(page.locator('#cacheresult')).to_have_text('保存なし')
        print('PASS browser image compare, Worker, IndexedDB persistence and deletion')
        data={'version':4,'users':[{'servants':{'101':{'cur':{'skills':[4,8,6],'appendSkills':[0,5,1,0,0],'favorite':True}}},'plans':[{'servants':{'101':{'skills':[10,10,10],'appendSkills':[0,10,1,0,0]}}}],'items':{'6501':200}}]}
        page.locator('#backup').set_input_files({'name':'synthetic.json','mimeType':'application/json','buffer':json.dumps(data).encode()})
        page.locator('#preview').click();expect(page.locator('#patchresult')).to_contain_text('"after": 120');expect(page.locator('#download')).to_be_enabled()
        with page.expect_download() as d: page.locator('#download').click()
        out=json.loads(d.value.path().read_text());assert out['users'][0]['plans']==data['users'][0]['plans'];assert out['users'][0]['items']['6501']==120;assert out['users'][0]['servants']['101']['cur']['skills']==[10,8,6]
        page.locator('#patch').fill('{"userIndex":0,"servants":{"101":{"appendSkills":[1,null,null,null,null]}}}');expect(page.locator('#download')).to_be_disabled();page.locator('#preview').click();expect(page.locator('#patchresult')).to_contain_text('出力を停止');expect(page.locator('#download')).to_be_disabled()
        # PoC-02: reference variants, local cache, crop batches and manual review.
        page.locator('#recognitionLink').click()
        expect(page.locator('h1')).to_have_text('認識候補の検証')
        for kind,variant,buf in [('101','base',png()),('101','alternate',png()),('102','base',png(1))]:
            page.locator('#refId').fill(kind);page.locator('#refVariant').fill(variant)
            page.locator('#refFile').set_input_files({'name':'synthetic.png','mimeType':'image/png','buffer':buf})
            page.locator('#addRef').click()
            expect(page.locator('#referenceStatus')).to_contain_text('登録しました')
        expect(page.locator('#referenceList')).to_contain_text('3画像 / 2種類')
        page.locator('#saveLibrary').click();expect(page.locator('#referenceStatus')).to_contain_text('保存しました')
        page.reload();expect(page.locator('#referenceList')).to_contain_text('0画像 / 0種類')
        page.locator('#loadLibrary').click();expect(page.locator('#referenceList')).to_contain_text('3画像 / 2種類')
        page.locator('#queryFile').set_input_files(image);expect(page.locator('#queryDimensions')).to_contain_text('32 × 32 px')
        page.locator('#cropRects').fill('0,0,32,32\n16,16,16,16')
        page.locator('#runMatch').click();expect(page.locator('#queryStatus')).to_contain_text('2領域')
        expect(page.locator('.match-row')).to_have_count(2)
        expect(page.locator('.match-row').first.locator('.candidate-table').nth(1).locator('tr').nth(1)).to_contain_text('101')
        expect(page.locator('.review-select').first).to_have_value('unreviewed')
        page.locator('.review-select').first.select_option('101')
        page.locator('.review-select').nth(1).select_option('unknown')
        with page.expect_download() as d: page.locator('#exportReview').click()
        review=json.loads(d.value.path().read_text())
        assert review['rows'][0]['selectedId']=='101' and review['rows'][0]['review']=='selected'
        assert review['rows'][1]['selectedId'] is None and review['rows'][1]['review']=='unknown'
        assert len(review['sourceSha256'])==64 and review['featureVersion']=='phash-spatial-rgb-v1'
        page.locator('.review-select').first.select_option('manual')
        page.locator('#exportReview').click();expect(page.locator('#exportStatus')).to_contain_text('手入力')
        page.locator('.match-row').first.locator('input').fill('900')
        with page.expect_download() as d: page.locator('#exportReview').click()
        assert json.loads(d.value.path().read_text())['rows'][0]['selectedId']=='900'
        page.locator('#cropRects').fill('31,31,2,2');expect(page.locator('#exportReview')).to_be_disabled()
        page.locator('#runMatch').click();expect(page.locator('#queryStatus')).to_contain_text('fully inside')
        expect(page.locator('.match-row')).to_have_count(0)
        # Independent synthetic validation on a distinct input image.
        page.locator('#queryFile').set_input_files({'name':'independent-synthetic.png','mimeType':'image/png','buffer':png(2)})
        expect(page.locator('#queryDimensions')).to_contain_text('32 × 32 px')
        page.locator('#cropRects').fill('0,0,32,32')
        with page.expect_download() as d: page.locator('#truthTemplate').click()
        truth=json.loads(d.value.path().read_text());assert truth['samples'][0]['expectedId']==''
        truth['samples'][0]['expectedId']='101'
        page.locator('#runMatch').click();expect(page.locator('#queryStatus')).to_contain_text('1領域')
        page.locator('.review-select').first.select_option('101')
        with page.expect_download() as d: page.locator('#exportReview').click()
        evaluated_report=json.loads(d.value.path().read_text())
        assert evaluated_report['schemaVersion']==2 and len(evaluated_report['referenceFingerprint'])==64
        assert len(evaluated_report['referenceManifest'])==3
        page.locator('#clearLibrary').click();expect(page.locator('#referenceList')).to_contain_text('0画像 / 0種類')
        page.reload();page.locator('#loadLibrary').click();expect(page.locator('#referenceStatus')).to_contain_text('ありません')
        print('PASS recognition variants, crop boundaries, local cache, candidate review and manual correction')
        page.locator('a[href="./evaluation.html"]').click()
        expect(page.locator('h1')).to_have_text('認識精度評価')
        page.locator('#reports').set_input_files({'name':'review.json','mimeType':'application/json','buffer':json.dumps(evaluated_report).encode()})
        page.locator('#truths').set_input_files({'name':'truth.json','mimeType':'application/json','buffer':json.dumps(truth).encode()})
        page.locator('#evaluate').click();expect(page.locator('#evaluationStatus')).to_contain_text('集計しました')
        with page.expect_download() as d: page.locator('#exportEval').click()
        metrics=json.loads(d.value.path().read_text())
        assert metrics['counts']['holdout']['known']==1 and metrics['rates']['holdout']['reviewAccuracyPct']==100
        print('PASS independent truth template and local evaluation JSON')
        page.goto(origin+'/dist/lab.html')
        # Layout: artificial cards, not actual game images.
        page.locator('#layoutLink').click()
        expect(page.locator('h1')).to_have_text('画面レイアウト検証')
        def layout_png(patterned=False):
            w,h=1536,707
            rows=bytearray()
            for y in range(h):
                rows.append(0)
                line=bytearray([20,55,130]*w)
                if any(top<=y<top+128 for top in [185,324,463,602]):
                    for c in range(7):
                        x=int(211+130.8*c)
                        line[x*3:(x+116)*3]=bytes([220,205,160])*116
                        if patterned and y%139>15:
                            line[(x+18)*3:(x+64)*3]=bytes([15,110,165])*46
                rows.extend(line)
            def chunk(t,d): return struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d)&0xffffffff)
            return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(rows))+chunk(b'IEND',b'')
        page.locator('#layoutFile').set_input_files({'name':'synthetic-layout.png','mimeType':'image/png','buffer':layout_png()})
        page.locator('#detect').click();expect(page.locator('#layoutStatus')).to_contain_text('完全カード: 21 / 不完全カード: 7')
        with page.expect_download() as d: page.locator('#layoutExport').click()
        geometry=json.loads(d.value.path().read_text())
        assert len(geometry['cells'])==28 and geometry['coordinateSystem']=='original-image-pixels'
        assert len(page.locator('#layoutCoords').input_value().splitlines())==21
        page.locator('#screen').select_option('append');expect(page.locator('#layoutExport')).to_be_disabled()
        page.goto(origin+'/dist/lab.html')
        print('PASS local layout detection, partial cards, crop coordinate export')
        # Independent material planner: synthetic Atlas-shaped data and local persistence.
        page.locator('#plannerLink').click()
        expect(page.locator('h1')).to_have_text('素材管理・育成計画')
        page.locator('#demoPlanner').click()
        expect(page.locator('#calculationStatus')).to_contain_text('5/5枠')
        with page.expect_download() as d: page.locator('#exportResult').click()
        result=json.loads(d.value.path().read_text())
        assert result['qp']['required']==22000
        coin=next(x for x in result['resources'] if x['id']=='90002')
        assert coin['required']==120 and coin['shortage']==20
        page.locator('input[data-item-id="90002"]').fill('130')
        expect(page.locator('#exportResult')).to_be_disabled()
        page.locator('#calculate').click()
        with page.expect_download() as d: page.locator('#exportResult').click()
        result=json.loads(d.value.path().read_text());assert next(x for x in result['resources'] if x['id']=='90002')['shortage']==0
        with page.expect_download() as d: page.locator('#saveCatalog').click()
        exported_master=d.value.path().read_bytes()
        page.locator('#saveLocal').click();expect(page.locator('#persistenceStatus')).to_have_text('保存しました')
        names_page=ctx.new_page()
        names_page.goto(origin+'/dist/skills.html')
        names_page.locator('#loadServantNames').click()
        expect(names_page.locator('#servantNameStatus')).to_contain_text('1種類の名前')
        names_page.close()
        page.reload();page.locator('#loadLocal').click();expect(page.locator('#persistenceStatus')).to_have_text('保存内容を復元しました')
        page.locator('#calculate').click();expect(page.locator('input[data-item-id="90002"]')).to_have_value('130')
        page.locator('#servantSelect').select_option('90001');page.locator('#addIndividual').click()
        expect(page.locator('#planStatus')).to_contain_text('2')
        # Round-trip plan with a duplicate kind kept as a distinct individual.
        with page.expect_download() as d: page.locator('#exportPlan').click()
        plan=json.loads(d.value.path().read_text());assert len(plan['individuals'])==2 and len({x['individualId'] for x in plan['individuals']})==2
        page.locator('#individualList select[data-field="normalTarget"]').last.select_option('9')
        page.locator('#calculate').click();expect(page.locator('#calculationStatus')).to_contain_text('未確定の枠あり')
        # Changes after recalculation/export must update the same owned individual.
        page.locator('#individualList select[data-field="normalCurrent"]').last.select_option('8')
        page.locator('#calculate').click();expect(page.locator('#calculationStatus')).to_contain_text('6/6枠')
        with page.expect_download() as d: page.locator('#exportPlan').click()
        updated=json.loads(d.value.path().read_text());assert updated['individuals'][1]['normal'][2]==8 and updated['individuals'][1]['normalTargets'][2]==9
        page.once('dialog',lambda d:d.accept())
        page.locator('#clearLocal').click();expect(page.locator('#persistenceStatus')).to_have_text('保存内容を削除しました')
        # A verified stock patch imports only on explicit confirmation.
        patch={'schemaVersion':1,'kind':'verified-item-stock','sourceSha256':'b'*64,'entries':[{'id':'90002','count':0,'row':0,'column':0}]}
        page.once('dialog',lambda d:d.dismiss())
        page.locator('#stockPatchFile').set_input_files({'name':'stock.json','mimeType':'application/json','buffer':json.dumps(patch).encode()})
        expect(page.locator('#stockImportStatus')).to_have_text('反映を中止しました')
        page.locator('#stockPatchFile').set_input_files([])
        page.once('dialog',lambda d:d.accept())
        page.locator('#stockPatchFile').set_input_files({'name':'stock.json','mimeType':'application/json','buffer':json.dumps(patch).encode()})
        expect(page.locator('#stockImportStatus')).to_contain_text('1件')
        page.locator('#calculate').click()
        with page.expect_download() as d: page.locator('#exportResult').click()
        imported=json.loads(d.value.path().read_text());assert next(x for x in imported['resources'] if x['id']=='90002')['owned']==0
        page.goto(origin+'/dist/lab.html')
        print('PASS independent planner, materials/coins/QP, unknown stock, local persistence and duplicate individuals')
        # Item count UI with artificial cards and generated glyphs.
        page.locator('#countLink').click()
        expect(page.locator('h1')).to_have_text('素材所持数認識')
        def count_image(strings):
            w,h=1536,707;rgb=bytearray([20,55,130]*(w*h))
            patterns={
              '0':['01110','11011','10001','10001','10001','11011','01110'],
              '1':['010','110','010','010','010','010','111'],
              '2':['01110','10001','00001','00010','00100','01000','11111'],
              '3':['11110','00001','00001','01110','00001','00001','11110'],
              '4':['00010','00110','01010','10010','11111','00010','00010'],
              '5':['11111','10000','10000','11110','00001','10001','01110'],
              '6':['01110','10000','10000','11110','10001','10001','01110'],
              '7':['11111','00001','00010','00100','01000','01000','01000'],
              '8':['01110','10001','10001','01110','10001','10001','01110'],
              '9':['01110','10001','10001','01111','00001','00001','01110'],
              ',':['11','11','01','10']}
            for col,s in enumerate(strings):
                x0=319+436*col;y0=124
                for y in range(y0+4,y0+126):rgb[(y*w+x0)*3:(y*w+x0+420)*3]=bytes([40,75,145])*420
                x=x0+139+15
                for ch in s:
                    pattern=patterns[ch];sy=2 if ch==',' else 3;y=y0+78+(20 if ch==',' else 3)
                    for j,line in enumerate(pattern):
                        for k,pixel in enumerate(line):
                            if pixel=='1':
                                for dy in range(sy):
                                    for dx in range(2):
                                        a=((y+j*sy+dy)*w+x+k*2+dx)*3
                                        rgb[a:a+3]=bytes([240,240,240])
                    x+=len(pattern[0])*2+3
            raw=b''.join(b'\0'+rgb[y*w*3:(y+1)*w*3] for y in range(h))
            def chunk(t,d): return struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d)&0xffffffff)
            return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(raw))+chunk(b'IEND',b'')
        page.locator('#countImage').set_input_files({'name':'artificial.png','mimeType':'image/png','buffer':count_image(['1,234,567,890','90,172'])})
        page.locator('#extractCounts').click();expect(page.locator('#countStatus')).to_contain_text('完全カード 2件')
        page.locator('.count-label').first.fill('1,234,567,890')
        page.locator('#trainCounts').click();expect(page.locator('#templateStatus')).to_contain_text('全11文字あり')
        with page.expect_download() as d: page.locator('#exportTemplates').click()
        templates=json.loads(d.value.path().read_text())
        page.reload();page.locator('#templateFile').set_input_files({'name':'templates.json','mimeType':'application/json','buffer':json.dumps(templates).encode()})
        expect(page.locator('#templateStatus')).to_contain_text('全11文字あり')
        page.locator('#countImage').set_input_files({'name':'artificial-test.png','mimeType':'image/png','buffer':count_image(['90,172','8,765'])})
        page.locator('#extractCounts').click();expect(page.locator('#countStatus')).to_contain_text('完全カード 2件')
        page.locator('#recognizeCounts').click();expect(page.locator('#countRows')).to_contain_text('認識候補: 90,172')
        first=page.locator('#countRows article').first
        expect(first.locator('.count-confirm')).not_to_be_checked()
        first.get_by_text('候補を個数欄に転記').click()
        first.locator('.count-item').fill('90002');first.locator('.count-confirm').check()
        with page.expect_download() as d: page.locator('#exportStock').click()
        stock=json.loads(d.value.path().read_text());assert len(stock['entries'])==1 and stock['entries'][0]['count']==90172
        first.locator('.count-label').fill('0');expect(first.locator('.count-confirm')).not_to_be_checked()
        first.locator('.count-label').fill('90,172')
        first.locator('.count-confirm').check()
        first.get_by_role('button',name='確認した素材IDでアイコン参照を登録').click()
        expect(page.locator('#itemRefStatus')).to_contain_text('1件')
        assets=[{'name':f'count-{i}.png','mimeType':'image/png','buffer':count_image(v)}
                for i,v in enumerate([['90,172','8,765'],['90,172','7,654']])]
        page.locator('#countImage').set_input_files(assets+[assets[0]])
        page.locator('#extractCounts').click()
        expect(page.locator('#countStatus')).to_contain_text('同一ファイルの除外 1件')
        page.locator('#suggestItems').click()
        for image in ['0','1']:
            page.locator('#countCapture').select_option(image)
            row=page.locator('#countRows article').first
            row.locator('.item-candidates').select_option('90002')
            expect(row.locator('.count-confirm')).not_to_be_checked()
            row.locator('.count-label').fill('90,172')
            row.locator('.count-confirm').check()
        with page.expect_download() as d: page.locator('#exportStockBatch').click()
        item_batch=json.loads(d.value.path().read_text(encoding='utf-8'))
        assert len(item_batch['captures'])==2
        expect(page.locator('#stockStatus')).to_contain_text('素材 1種類')
        page.goto(origin+'/dist/planner.html')
        page.locator('#demoPlanner').click()
        page.once('dialog',lambda d:d.accept())
        page.locator('#stockPatchFile').set_input_files({
            'name':'batch-stock.json','mimeType':'application/json','buffer':json.dumps(item_batch).encode()
        })
        expect(page.locator('#stockImportStatus')).to_contain_text('1件')
        print('PASS item icon references and equal stock from overlapping captures')
        page.goto(origin+'/dist/lab.html')
        print('PASS local count glyph training, template round trip, manual verification and stock export')
        # Normal skill recognition: train on artificial labels, then classify a different image.
        page.locator('#skillsLink').click()
        expect(page.locator('h1')).to_have_text('通常スキルの数字認識')
        page.locator('#skillFormat').select_option('boxes')
        def skill_image(values):
            return bytes(page.evaluate("""values => {
                const canvas = document.createElement('canvas');
                canvas.width = 1536; canvas.height = 707;
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#143782'; ctx.fillRect(0, 0, 1536, 707);
                const shapes = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg',
                                'acdefg', 'abc', 'abcdefg', 'abcdfg'];
                const rects = {
                    a: [1,0,8,2], b: [7,2,3,6], c: [7,10,3,6], d: [1,16,8,2],
                    e: [0,10,3,6], f: [0,2,3,6], g: [1,8,8,2]
                };
                for (let col = 0; col < 7; col++) {
                    const x = Math.floor(211 + col * 130.8);
                    ctx.fillStyle = '#2b476e'; ctx.fillRect(x, 189, 116, 124);
                    for (let slot = 0; slot < 3; slot++) {
                        const level = values[col]?.[slot];
                        if (level == null) continue;
                        const left = x + 29 + Math.round(slot * 82 / 3);
                        ctx.fillStyle = '#f5f5f5';
                        if (level === 0) {
                            ctx.fillRect(left + 8, 274, 8, 2);
                        } else {
                            const digits = String(level);
                            const start = left + (digits.length === 2 ? 3 : 8);
                            Array.from(digits).forEach((digit, i) => {
                                for (const key of shapes[Number(digit)]) {
                                    const [dx,dy,w,h] = rects[key];
                                    ctx.fillRect(start + i * 12 + dx, 264 + dy, w, h);
                                }
                            });
                        }
                    }
                }
                return Array.from(atob(canvas.toDataURL().split(',')[1]), c => c.charCodeAt(0));
            }""", values))
        train_levels=[[1,2,3],[4,5,6],[7,8,9],[10,0,None]]
        def open_skills(values):
            page.locator('#skillImage').set_input_files({
                'name':'synthetic-skills.png','mimeType':'image/png','buffer':skill_image(values)
            })
            page.locator('#extractSkills').click()
            expect(page.locator('#skillStatus')).to_contain_text('完全カード 7件')
        open_skills(train_levels)
        expect(page.locator('#suggestSkills')).to_be_disabled()
        for i, levels in enumerate(train_levels):
            card=page.locator('#skillCards article').nth(i)
            for j, level in enumerate(levels):
                if level is not None:
                    card.locator('.skill-value').nth(j).select_option(str(level))
                    card.locator('.skill-confirm').nth(j).check()
        page.locator('#trainSkills').click()
        expect(page.locator('#skillTemplateStatus')).to_contain_text('11件')
        with page.expect_download() as d: page.locator('#saveSkillTemplates').click()
        skill_pack=json.loads(d.value.path().read_text(encoding='utf-8'))
        page.reload()
        page.locator('#skillFormat').select_option('boxes')
        page.locator('#skillTemplateFile').set_input_files({
            'name':'skill-template.json','mimeType':'application/json','buffer':json.dumps(skill_pack).encode()
        })
        expect(page.locator('#skillTemplateStatus')).to_contain_text('Lv.1～10 あり')
        open_skills([[10,0,1],[10,None,1]])
        expect(page.locator('#exportSkills')).to_be_disabled()
        page.locator('#suggestSkills').click()
        first_card,second_card=[page.locator('#skillCards article').nth(i) for i in range(2)]
        expect(first_card.locator('.skill-candidate')).to_have_text(['候補 Lv.10','候補 未解放（−）','候補 Lv.1'])
        expect(second_card.locator('.skill-candidate')).to_have_text(['候補 Lv.10','候補 不明','候補 Lv.1'])
        first_card.get_by_role('button',name='候補を転記').nth(1).click()
        expect(first_card.locator('.skill-confirm').nth(1)).not_to_be_checked()
        expect(page.locator('#exportSkills')).to_be_disabled()
        first_card.locator('.skill-confirm').nth(1).check()
        second_card.get_by_role('button',name='候補を転記').first.click()
        second_card.locator('.skill-confirm').first.check()
        with page.expect_download() as d: page.locator('#exportSkills').click()
        skills=json.loads(d.value.path().read_text(encoding='utf-8'))
        assert skills['entries']==[
            {'row':0,'column':0,'normal':[None,0,None]},
            {'row':0,'column':1,'normal':[10,None,None]}
        ], skills
        second_card.locator('.skill-value').first.select_option('9')
        expect(second_card.locator('.skill-confirm').first).not_to_be_checked()
        open_skills([[1,2,3]])
        expect(page.locator('#exportSkills')).to_be_disabled()
        page.goto(origin+'/dist/lab.html')
        print('PASS normal skill recognition, template round trip, locked versus unknown and manual review')
        page.locator('#skillsLink').click()
        page.locator('#skillMode').select_option('append')
        page.locator('#skillFormat').select_option('boxes')
        expect(page.locator('h1')).to_have_text('アペンドスキル・コイン認識')
        def append_image(levels, counts, variant):
            return bytes(page.evaluate("""([levels, counts, variant]) => {
                const canvas = document.createElement('canvas');
                canvas.width = 1536; canvas.height = 707;
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#143782'; ctx.fillRect(0, 0, 1536, 707);
                ctx.fillStyle = '#12345' + variant; ctx.fillRect(0, 0, 5, 5);
                const glyphs = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'];
                const rects = {
                    a: [1,0,8,2], b: [7,2,3,6], c: [7,10,3,6], d: [1,16,8,2],
                    e: [0,10,3,6], f: [0,2,3,6], g: [1,8,8,2]
                };
                function digit(ch, left, top, sx, sy, coin) {
                    const shape = ch === '1' && coin ? 'bcd' : glyphs[Number(ch)];
                    for (const key of shape) {
                        const [x,y,w,h] = rects[key];
                        ctx.fillRect(left + Math.round(x*sx), top + Math.round(y*sy),
                                     Math.max(1, Math.round(w*sx)), Math.max(1, Math.round(h*sy)));
                    }
                }
                for (let col = 0; col < 8; col++) {
                    const x = Math.floor(232 + col * 137.2);
                    ctx.fillStyle = '#2b476e'; ctx.fillRect(x, 189, 122, 130);
                    if (col === 3 && variant === 3) {
                        ctx.fillStyle = '#ffeedd'; ctx.fillRect(x + 17, 215, 91, 33);
                    }
                    ctx.fillStyle = '#f5f5f5';
                    for (let slot = 0; slot < 5; slot++) {
                        const value = levels[col]?.[slot];
                        if (value == null) continue;
                        const left = x + 14 + Math.round(slot * 103 / 5);
                        if (value === 0) ctx.fillRect(left + 6, 273, 8, 2);
                        else Array.from(String(value)).forEach((ch, i) =>
                            digit(ch, left + (value === 10 ? 2 : 6) + i*8, 265, .7, 1, false));
                    }
                    let left = x + 13;
                    for (const ch of counts[col] ?? '') {
                        if (ch === ',') {
                            ctx.fillRect(left + 1, 296, 3, 4);
                            ctx.fillRect(left, 299, 3, 2);
                            left += 5;
                        } else {
                            digit(ch, left, 285, .7, .85, true);
                            left += 9;
                        }
                    }
                }
                return Array.from(atob(canvas.toDataURL().split(',')[1]), c => c.charCodeAt(0));
            }""", [levels,counts,variant]))
        def append_file(name, levels, counts, variant):
            return {'name':name,'mimeType':'image/png','buffer':append_image(levels,counts,variant)}
        all_levels=[[1,2,3,4,5],[6,7,8,9,10],[0]]
        sample=append_file('append-training.png',all_levels,['1,234,567,890'],1)
        page.locator('#skillImage').set_input_files(sample)
        page.locator('#extractSkills').click()
        expect(page.locator('#skillStatus')).to_contain_text('完全カード 8件')
        for i, levels in enumerate(all_levels):
            card=page.locator('#skillCards article').nth(i)
            for j, level in enumerate(levels):
                card.locator('.skill-value').nth(j).select_option(str(level))
                card.locator('.skill-confirm').nth(j).check()
        page.locator('#trainSkills').click()
        expect(page.locator('#skillTemplateStatus')).to_contain_text('11件')
        card=page.locator('#skillCards article').first
        card.locator('.skill-coins').fill('1,234,567,890')
        card.locator('.skill-coins-confirm').check()
        page.locator('#trainCoins').click()
        expect(page.locator('#coinStatus')).to_contain_text('不足文字 なし')
        card.locator('.skill-kind').fill('90001')
        card.locator('.skill-kind-confirm').check()
        card.get_by_role('button',name='この図鑑番号で顔画像の参照を登録').click()
        expect(page.locator('#servantRefStatus')).to_contain_text('1件')
        with page.expect_download() as d: page.locator('#saveServantRefs').click()
        face_pack=json.loads(d.value.path().read_text(encoding='utf-8'))
        assert face_pack['schemaVersion']==2 and face_pack['centered'][0]['id']=='90001' and not face_pack['legacy']

        common_levels=[10,0,2,3,1]
        left=append_file('left.png',[[]]*7+[common_levels],['']*7+['90,172'],2)
        right=append_file('right.png',[common_levels],['90,172'],3)
        page.locator('#skillImage').set_input_files([left,right,right])
        page.locator('#extractSkills').click()
        expect(page.locator('#skillStatus')).to_contain_text('同一ファイルの除外 1件')
        page.locator('#suggestSkills').click()
        page.locator('#suggestCoins').click()
        page.locator('#suggestServants').click()
        page.locator('#servantNamesFile').set_input_files({
            'name':'exported-master.json','mimeType':'application/json','buffer':exported_master
        })
        expect(page.locator('#servantNameStatus')).to_contain_text('1種類の名前')
        page.locator('#skillCapture').select_option('1')
        expect(page.locator('#skillCards article').nth(3).locator('.skill-kind-no-match')).to_be_visible()
        for image, position in [('0',7),('1',0)]:
            page.locator('#skillCapture').select_option(image)
            card=page.locator('#skillCards article').nth(position)
            expect(card.locator('.skill-candidate')).to_have_text(['候補 Lv.10','候補 未解放（−）','候補 Lv.2','候補 Lv.3','候補 Lv.1'])
            expect(card.locator('.coin-candidate')).to_have_text('コイン候補 90,172')
            expect(card.locator('.skill-kind-candidates option[value="90001"]')).to_have_text('No.90001 架空サーヴァント')
            card.locator('.skill-kind-candidates').select_option('90001')
            expect(card.locator('.skill-kind-name')).to_have_text('No.90001 架空サーヴァント')
            expect(card.locator('.skill-kind-confirm')).not_to_be_checked()
            card.locator('.skill-kind-confirm').check()
            for j, level in enumerate(common_levels):
                card.locator('.skill-value').nth(j).select_option(str(level))
                card.locator('.skill-confirm').nth(j).check()
            card.get_by_role('button',name='コイン候補を転記').click()
            expect(card.locator('.skill-coins-confirm')).not_to_be_checked()
            card.locator('.skill-coins-confirm').check()
        page.locator('#suggestOverlaps').click()
        page.locator('.skill-overlap').select_option('1')
        with page.expect_download() as d: page.locator('#exportSkillBatch').click()
        append_batch=json.loads(d.value.path().read_text(encoding='utf-8'))
        assert len(append_batch['entries'])==1 and len(append_batch['entries'][0]['observations'])==2
        assert append_batch['entries'][0]['coins']==90172

        page.goto(origin+'/dist/planner.html')
        page.locator('#demoPlanner').click()
        page.locator('#servantSelect').select_option('90001')
        page.locator('#addIndividual').click()
        page.locator('#skillBatchFile').set_input_files({
            'name':'append-review.json','mimeType':'application/json','buffer':json.dumps(append_batch).encode()
        })
        assignment=page.locator('#skillAssignments select').first
        expect(assignment).to_have_value('')
        second_id=assignment.locator('option').last.get_attribute('value')
        assignment.select_option(second_id)
        page.once('dialog',lambda d:d.dismiss())
        page.locator('#applySkills').click()
        expect(page.locator('#skillImportStatus')).to_have_text('反映を中止しました')
        page.once('dialog',lambda d:d.accept())
        page.locator('#applySkills').click()
        expect(page.locator('#skillImportStatus')).to_contain_text('反映しました')
        expect(page.locator('#individualList article').first.locator('select[data-field="appendCurrent"]').first).to_have_value('0')
        expect(page.locator('#individualList article').last.locator('select[data-field="appendCurrent"]').first).to_have_value('10')
        with page.expect_download() as d: page.locator('#exportPlan').click()
        after_batch=json.loads(d.value.path().read_text(encoding='utf-8'))
        assert after_batch['stock']['90002']==90172
        assert after_batch['individuals'][0]['appendTargets']==[2,None,10,None,None]
        print('PASS append level and coin candidates, portrait references, duplicate capture review and per-copy planner import')
        page.goto(origin+'/dist/skills.html')
        page.locator('#skillMode').select_option('append')
        page.locator('#skillFormat').select_option('boxes')
        page.locator('#skillMode').select_option('exchange')
        expect(page.locator('#skillNumbers')).to_be_visible()
        expect(page.locator('#skillFormatRow')).to_be_hidden()
        expect(page.locator('#skillTemplateStatus')).to_contain_text('登録済み')
        expect(page.locator('#coinTools')).to_be_hidden()
        page.locator('#skillImage').set_input_files(sample)
        page.locator('#extractSkills').click()
        expect(page.locator('#skillCards article')).to_have_count(8)
        expect(page.locator('.skill-value')).to_have_count(40)
        expect(page.locator('.skill-coins')).to_have_count(0)
        page.get_by_text('図鑑の顔アイコンを参照に追加',exact=True).click()
        page.locator('#atlasPortraitId').fill('90001')
        page.locator('#atlasPortraitFile').set_input_files({'name':'not-an-icon.png','mimeType':'image/png','buffer':png()})
        page.locator('#addAtlasPortrait').click()
        expect(page.locator('#servantRefStatus')).to_contain_text('正方形の顔アイコン')
        page.locator('#atlasPortraitFile').set_input_files({'name':'local-icon.png','mimeType':'image/png','buffer':png(size=64)})
        page.locator('#addAtlasPortrait').click()
        expect(page.locator('#servantRefStatus')).to_contain_text('1件の顔参照')
        with page.expect_download() as d: page.locator('#saveServantRefs').click()
        assert json.loads(d.value.path().read_text())['centered'][0]['id']=='90001'
        page.locator('#suggestServants').click()
        assert not any(value for value in page.locator('.skill-kind-confirm').evaluate_all('els=>els.map(e=>e.checked)'))
        expect(page.locator('#exportSkillBatch')).to_be_disabled()
        card=page.locator('#skillCards article').first
        card.locator('.skill-kind').fill('90001')
        card.locator('.skill-kind-confirm').check()
        card.locator('.skill-value').nth(0).select_option('0')
        card.locator('.skill-confirm').nth(0).check()
        card.locator('.skill-value').nth(1).select_option('10')
        expect(card.locator('.skill-confirm').nth(1)).not_to_be_checked()
        with page.expect_download() as d: page.locator('#exportSkillBatch').click()
        exchange_file=d.value.path().read_bytes()
        exchange_batch=json.loads(exchange_file)
        assert exchange_batch['mode']=='append' and len(exchange_batch['entries'])==1
        assert exchange_batch['entries'][0]['levels']==[0,None,None,None,None] and exchange_batch['entries'][0]['coins'] is None
        page.locator('#skillMode').select_option('append')
        expect(page.locator('#skillFormat')).to_have_value('boxes')
        expect(page.locator('#skillTemplateStatus')).to_contain_text('不足レベル')
        page.goto(origin+'/dist/planner.html')
        page.locator('#demoPlanner').click()
        page.locator('#servantSelect').select_option('90001')
        page.locator('#addIndividual').click()
        second=page.locator('#individualList article').last.locator('select[data-field="appendCurrent"]')
        expect(second.nth(0)).to_have_value('')
        page.locator('#skillBatchFile').set_input_files({'name':'exchange-review.json','mimeType':'application/json','buffer':exchange_file})
        assignment=page.locator('#skillAssignments select').first
        expect(assignment).to_have_value('')
        assignment.select_option(assignment.locator('option').last.get_attribute('value'))
        page.once('dialog',lambda d:d.accept())
        page.locator('#applySkills').click()
        expect(page.locator('#skillImportStatus')).to_contain_text('反映しました')
        expect(second.nth(0)).to_have_value('0')
        expect(second.nth(1)).to_have_value('')
        print('PASS exchange portrait and slot review, local catalog icon import, and confirmed-only planner import')
        page.goto(origin+'/dist/lab.html')
        assert all(u.startswith(origin+'/') or u.startswith('blob:') for u in requests),requests
        print('PASS browser JSON preview, download, warning block; zero external requests during private processing')
        page.locator('#probe').click();expect(page.locator('#proberesult')).to_contain_text('取得条件');assert not any('atlasacademy.io' in u for u in requests)
        page.locator('#permission').check();page.locator('#probe').click();expect(page.locator('#proberesult')).to_contain_text('JSON解析成功')
        page.locator('#probeurl').fill('https://static.atlasacademy.io/test.png');page.locator('#probe').click();expect(page.locator('#proberesult')).to_contain_text('Canvasピクセル読み取り成功')
        page.locator('#probeurl').fill('https://static.atlasacademy.io/blocked.png');page.locator('#probe').click();expect(page.locator('#proberesult')).to_contain_text('取得失敗')
        assert not errors,errors
        print('PASS explicit external probe opt-in, mocked JSON/image success, mocked connection failure')
        # Public app: local screenshots through review, calculation, and portable storage.
        workflow=b.new_context(accept_downloads=True,viewport={'width':1200,'height':900})
        api='https://api.atlasacademy.io'
        asset_host='https://static.atlasacademy.io'
        atlas_faces={}
        atlas_catalog=None
        atlas_directory_blocked=False
        material={'id':701,'name':'架空の素材','type':'skillLvUp','uses':['skill'],'background':'bronze'}
        silver={'id':7030,'name':'架空の銀素材','type':'skillLvUp','uses':['skill'],'background':'silver'}
        gold={'id':7020,'name':'架空の金素材','type':'skillLvUp','uses':['skill'],'background':'gold'}
        piece={'id':7001,'name':'セイバーピース','type':'tdLvUp','uses':['ascension'],'background':'silver'}
        monument={'id':7101,'name':'セイバーモニュメント','type':'tdLvUp','uses':['ascension'],'background':'gold'}
        unrelated={'id':7999,'name':'聖杯','type':'tdLvUp','uses':[],'background':'gold'}
        coin={'id':801,'name':'架空のコイン','type':'svtCoin'}
        normal={str(level):{'qp':100,'items':[{'item':material,'amount':1}]} for level in range(1,10)}
        normal['9']['items'].extend({'item':entry,'amount':1} for entry in [gold,silver,piece,monument,unrelated])
        append={str(level):{'qp':200,'items':[]} for level in range(1,10)}
        early_servants=[{'id':i,'collectionNo':i,'name':f'テスト{i}','type':'normal'} for i in range(1,141)]
        early_servants[136]['className']='archer'
        routes={
            '/export/JP/basic_servant.json':early_servants+[{'id':100100,'collectionNo':268,'name':'検証サーヴァント','className':'saber','type':'normal'}],
            '/export/JP/nice_item.json':[material,coin,silver,gold,piece,monument,unrelated],
            '/nice/JP/servant/268':{'id':501,'collectionNo':268,'name':'検証サーヴァント',
                                   'skillMaterials':normal,'appendSkillMaterials':append,
                                   'appendPassive':[{'num':slot,'unlockMaterials':[{'item':coin,'amount':120}]} for slot in range(100,105)],
                                   'coin':{'item':coin}},
            '/nice/JP/servant/137':{'id':137,'collectionNo':137,'name':'テスト137',
                                   'skillMaterials':normal,'appendSkillMaterials':append,'appendPassive':[]},
            '/nice/JP/servant/139':{'id':139,'collectionNo':139,'name':'テスト139',
                                   'skillMaterials':normal,'appendSkillMaterials':append,'appendPassive':[]},
        }
        api_calls=[]
        unexpected_external=[]
        def app_route(route):
            url=route.request.url
            if url==origin+'/dist/atlas-face-catalog.json':
                if atlas_catalog is None:
                    route.fulfill(status=404)
                else:
                    route.fulfill(json=atlas_catalog)
            elif url.startswith(origin+'/'):
                route.continue_()
            elif url.startswith(api) and url[len(api):] in routes:
                api_calls.append((route.request.method,url[len(api):],route.request.post_data))
                if atlas_directory_blocked and url.endswith('/basic_servant.json'):
                    route.fulfill(status=503,headers={'access-control-allow-origin':'*'})
                else:
                    route.fulfill(json=routes[url[len(api):]],headers={'access-control-allow-origin':'*'})
            elif url in atlas_faces:
                api_calls.append((route.request.method,url,route.request.post_data))
                asset=atlas_faces[url]
                route.fulfill(status=200 if asset else 404,body=asset or b'',content_type='image/png',
                              headers={'access-control-allow-origin':'*'})
            elif url.startswith(asset_host+'/JP/ClassIcons/'):
                route.fulfill(status=404,headers={'access-control-allow-origin':'*'})
            else:
                unexpected_external.append(url)
                route.abort()
        workflow.route('**/*',app_route)
        app=workflow.new_page()
        errors=[]
        app.on('pageerror',lambda e:errors.append(str(e)))
        app.goto(origin+'/dist/index.html')
        expect(app.locator('#pick')).to_be_enabled()
        expect(app.locator('#openReview')).to_be_hidden()
        assert app.evaluate("Boolean(document.querySelector('#openReview').compareDocumentPosition(document.querySelector('#captures')) & Node.DOCUMENT_POSITION_FOLLOWING)")
        synthetic={'name':'cards.png','mimeType':'image/png','buffer':layout_png(patterned=True)}
        plain={'name':'unknown-layout.png','mimeType':'image/png','buffer':png()}
        app.locator('#screenshots').set_input_files([synthetic,plain])
        expect(app.locator('#intakeStatus')).to_contain_text('2枚を追加',timeout=15000)
        expect(app.locator('#openReview')).to_be_enabled()
        expect(app.locator('#intakeSummary')).to_have_text('読み取り完了 1枚 ／ 要確認 1枚')
        expect(app.locator('#captures select')).to_have_count(2)
        capture_type=app.get_by_label('cards.pngの画面種別')
        expect(capture_type).to_have_value('normal')
        expect(capture_type.locator('option')).to_have_text(
            ['通常スキル','アペンドスキル','素材所持数','自動判定で読み直す'])
        expect(app.get_by_label('unknown-layout.pngの画面種別')).to_have_value('')
        assert api_calls==[]
        app.locator('#openReview').click()
        expect(app.locator('#reviewTable th.desktop-only')).to_have_count(3)
        expect(app.locator('#reviewTable').get_by_alt_text('サーヴァントの切り出し').first).to_be_visible()
        expect(app.locator('#reviewTable').get_by_alt_text('スキルレベルの切り出し').first).to_be_visible()
        thumbs=app.locator('#reviewTable .reading-thumbnails').first
        portrait=thumbs.locator('.portrait').bounding_box()
        levels=thumbs.locator('.levels').bounding_box()
        assert portrait['width'] >= 60 and portrait['height'] > levels['height']
        assert abs(levels['height'] - 21.6) < 0.1
        app.set_viewport_size({'width':320,'height':740})
        expect(app.locator('#reviewTable td.compact-cell').first).to_be_visible()
        expect(app.locator('#reviewTable th.desktop-only').first).to_be_hidden()
        tab_positions=[tab.bounding_box()['y'] for tab in app.locator('#reviewTabs button').all()]
        assert tab_positions[0] == tab_positions[1] < tab_positions[2] == tab_positions[3]
        assert app.locator('#quickCalculate').bounding_box()['y'] < app.locator('#reviewTable').bounding_box()['y']
        expect(app.locator('#reviewCounts')).to_contain_text('要確認')
        assert app.evaluate('document.documentElement.scrollWidth===innerWidth')
        app.set_viewport_size({'width':1200,'height':900})
        pack=app.evaluate("""async encoded => {
            const {inspectScreenshot,emptyLearning} = await import('./workflow-images.js');
            const bytes=Uint8Array.from(atob(encoded), b=>b.charCodeAt(0));
            const capture=await inspectScreenshot(new File([bytes],'fixture.png'), '1'.repeat(64), emptyLearning());
            return {schemaVersion:1,kind:'servant',references:[{id:'268',variant:'synthetic-legacy',label:'268',
                sourceSha256:'1'.repeat(64), feature:capture.rows[0].portrait.legacy}]};
        }""",base64.b64encode(synthetic['buffer']).decode())
        app.locator('#settings').click()
        expect(app.locator('#preferences').get_by_role('link',name='X（Twitter）で連絡する @syosinsya_3')).to_have_attribute(
            'href','https://x.com/syosinsya_3')
        app.get_by_text('サーヴァント識別データ',exact=True).click()
        app.locator('#servantRefsIn').set_input_files({'name':'references.json','mimeType':'application/json','buffer':json.dumps(pack).encode()})
        expect(app.locator('#servantRefsStatus')).to_contain_text('1件追加')
        app.locator('#closeSettings').click()
        expect(app.locator('#reviewTable tbody button').first).to_have_text('剣 検証サーヴァント（候補）')
        expect(app.get_by_role('button',name='「剣 検証サーヴァント」で名前を確定').first).to_be_visible()
        app.locator('#quickCalculate').click()
        expect(app.locator('#rowEditor')).to_be_visible()
        expect(app.locator('#rowEditor').get_by_alt_text('スキルレベルの切り出し')).to_be_visible()
        expect(app.locator('#editStatus')).to_contain_text('確認後に計算が始まります')
        servant=app.get_by_label('サーヴァント',exact=True)
        choices=app.get_by_label('サーヴァントの候補')
        expect(choices.locator('option')).to_have_count(141)
        expect(servant).to_have_value('検証サーヴァント')
        expect(choices).to_have_value('268')
        servant.fill('２６８')
        expect(choices.locator('option')).to_have_text(['剣 検証サーヴァント'])
        choices.select_option('268')
        expect(app.get_by_label('通常スキル 3',exact=True).locator('option')).to_have_count(11)
        app.get_by_label('通常スキル 1',exact=True).select_option('7')
        app.get_by_label('通常スキル 2',exact=True).select_option('5')
        app.get_by_label('通常スキル 3',exact=True).select_option('1')
        with app.expect_request(f'{api}/nice/JP/servant/268'):
            app.get_by_role('button',name='この内容で確定').click()
        expect(app.locator('#resultData')).to_contain_text('計算対象 通常スキルのみ')
        expect(app.locator('#resultData .table-panel tbody tr td:first-child')).to_have_text(
            ['架空の素材','セイバーピース','架空の銀素材','架空の金素材','セイバーモニュメント'])
        expect(app.locator('#modeBreakdown')).not_to_have_attribute('open','')
        app.locator('#modeBreakdown summary').click()
        expect(app.locator('#modeBreakdown th').last).to_have_text('アペンド')
        app.locator('#servantBreakdown summary').click()
        expect(app.locator('#servantBreakdown h3')).to_have_text('剣 検証サーヴァント')
        expect(app.locator('#servantBreakdown dl')).to_contain_text('架空の素材')
        assert '聖杯' not in app.locator('#resultData').text_content()
        app.locator('a[data-view="review"]').click()
        expect(app.locator('#reviewTable')).to_contain_text('剣 検証サーヴァント')
        with app.expect_file_chooser() as extra:
            app.locator('#moreScreenshots').click()
        extra.value.set_files([synthetic,{'name':'extra.png','mimeType':'image/png','buffer':png(variant=1)}])
        expect(app.locator('#reviewStatus')).to_contain_text('同じ画像1枚を除外')
        expect(app.locator('#reviewTable')).to_contain_text('確認済み')
        app.locator('#reviewOnlyPending').check()
        expect(app.locator('#reviewTable .flag:not(.review)')).to_have_count(0)
        assert app.evaluate("""() => {
            const count = Number(document.getElementById('reviewCounts').textContent.match(/要確認 ([0-9]+)件/)[1]);
            return document.querySelectorAll('#reviewTable tbody tr').length === count;
        }""")
        app.locator('#reviewOnlyPending').uncheck()
        expect(app.locator('#reviewTable')).to_contain_text('確認済み')
        app.locator('#quickCalculate').click()
        expect(app.locator('#resultData')).to_contain_text('不足素材 0種類')
        expect(app.locator('#resultData')).to_contain_text('必要QP 1,700')
        expect(app.locator('#resultData')).to_contain_text('計算対象 通常スキルのみ')
        assert len([call for call in api_calls if call[1]=='/nice/JP/servant/268'])==1
        app.locator('a[data-view="review"]').click()
        app.locator('#reviewScope').select_option('both')
        app.locator('#quickCalculate').click()
        expect(app.locator('#resultData')).to_contain_text('必要QP 10,700')
        expect(app.locator('#resultData')).to_contain_text('計算対象 通常スキルとアペンドスキル')
        expect(app.locator('#resultData')).not_to_contain_text('コイン')
        expect(app.locator('#resultData')).to_contain_text('所持数未入力 5種類')
        app.set_viewport_size({'width':375,'height':812})
        assert app.evaluate('document.documentElement.scrollWidth===innerWidth')
        app.locator('#servantBreakdown summary').click()
        count=app.get_by_label('架空の素材の所持数')
        expect(count).to_have_value('')
        count.fill('0')
        count.press('Tab')
        expect(app.locator('#resultData')).to_contain_text('不足素材 1種類')
        expect(app.locator('#resultData')).to_contain_text('所持数未入力 4種類')
        expect(app.locator('#servantBreakdown')).to_have_attribute('open','')
        expect(app.locator('#resultData .shortage')).to_have_text('17')
        expect(app.locator('#resultData .table-panel input').last).to_have_attribute('aria-label','架空の素材の所持数')
        gold_count=app.get_by_label('架空の金素材の所持数')
        gold_count.fill('0')
        gold_count.press('Tab')
        app.get_by_label('並び順').select_option('shortage')
        app.get_by_label('不足素材だけ表示').check()
        displayed=app.locator('.stock-panel tbody tr:visible td:first-child')
        expect(displayed).to_have_text(['架空の素材','架空の金素材'])
        expect(app.locator('#resultData')).to_contain_text('所持数未入力 3種類')
        count.fill('99')
        count.press('Tab')
        expect(displayed).to_have_text(['架空の金素材'])
        gold_count.fill('99')
        gold_count.press('Tab')
        expect(displayed).to_have_count(0)
        expect(app.locator('.stock-panel .empty')).to_be_visible()
        app.get_by_label('不足素材だけ表示').uncheck()
        app.get_by_label('並び順').select_option('material')
        gold_count.fill('')
        gold_count.press('Tab')
        count.fill('0')
        count.press('Tab')
        expect(app.locator('#resultData')).to_contain_text('所持数未入力 4種類')

        unavailable_context=b.new_context()
        unavailable_context.route('**/*',app_route)
        unavailable=unavailable_context.new_page()
        unavailable.route(api+'/nice/JP/servant/140',lambda route: route.fulfill(
            status=503,headers={'access-control-allow-origin':'*'}))
        unavailable.goto(origin+'/dist/index.html#goals')
        expect(unavailable.locator('#goalServant')).to_be_disabled()
        unavailable.locator('#addServant').click()
        unavailable.get_by_role('searchbox',name='サーヴァント').fill('140')
        unavailable.get_by_role('button',name='この内容で確定').click()
        unavailable.locator('#calculate').click()
        expect(unavailable.locator('#calculationStatus')).to_contain_text('計算結果を表示できません')
        expect(unavailable.locator('#resultData .metric')).to_have_count(0)
        expect(unavailable.locator('#retryCalculation')).to_have_text('再試行')
        unavailable.locator('a[data-view="goals"]').click()
        unavailable.locator('#addServant').click()
        unavailable.get_by_role('searchbox',name='サーヴァント').fill('268')
        unavailable.get_by_role('button',name='この内容で確定').click()
        unavailable.locator('#calculate').click()
        expect(unavailable.locator('#calculationStatus')).to_contain_text('3 / 6 枠')
        unavailable.locator('#servantBreakdown summary').click()
        expect(unavailable.locator('.servant-result').filter(has_text='テスト140')).to_have_text('テスト140 · 3枠未計算')
        unavailable_context.close()

        app.locator('a[data-view="import"]').click()
        app.once('dialog',lambda d:d.dismiss())
        capture_type.select_option('auto')
        expect(capture_type).to_be_enabled()
        expect(capture_type).to_have_value('normal')
        app.locator('#openReview').click()
        expect(app.locator('#reviewTable .table-row-button').filter(has_text='剣 検証サーヴァント')).to_be_visible()
        app.locator('a[data-view="import"]').click()
        app.locator('#captures article').filter(has_text='unknown-layout.png').locator('select').select_option('items')
        app.get_by_role('button',name='画像を見て手入力').click()
        material_search=app.get_by_label('素材',exact=True)
        material_choices=app.get_by_label('素材の候補')
        expect(material_choices.locator('option')).to_have_text(['架空の素材','セイバーピース','架空の銀素材','架空の金素材','セイバーモニュメント'])
        material_search.fill('701')
        app.get_by_label('所持数',exact=True).fill('0')
        app.get_by_role('button',name='この内容で確定').click()
        expect(app.locator('#editStatus')).to_contain_text('素材名を検索')
        material_search.fill('架空')
        material_choices.select_option('701')
        expect(material_search).to_have_value('架空の素材')
        app.get_by_role('button',name='この内容で確定').click()
        app.locator('a[data-view="review"]').click()
        app.locator('#reviewTabs button[data-kind="items"]').click()
        expect(app.locator('#reviewTable')).to_contain_text('架空の素材')
        expect(app.locator('#reviewTable')).not_to_contain_text('701')
        expect(app.locator('#review')).to_contain_text('未開放のスキルはLv.1として計算します。')
        app.locator('a[data-view="goals"]').click()
        app.locator('#addServant').click()
        expect(app.get_by_label('サーヴァントの候補').locator('option')).to_have_count(141)
        app.locator('#closeEditor').click()
        expect(app.get_by_label('通常スキル 1 現在')).to_have_value('7')
        expect(app.get_by_label('アペンドスキル 5 現在')).to_have_value('1')
        expect(app.get_by_label('アペンドスキル 5 目標')).to_have_value('10')
        app.get_by_label('通常スキル 1 目標').select_option('8')
        expect(app.locator('#saveStatus')).to_have_text('自動保存済み')
        app.reload()
        expect(app.get_by_label('通常スキル 1 目標')).to_have_value('8')
        app.locator('#settings').click()
        app.get_by_text('サーヴァント識別データ',exact=True).click()
        with app.expect_download() as reference_backup:
            app.locator('#servantRefsOut').click()
        reference_json=json.loads(reference_backup.value.path().read_bytes())
        assert reference_json.keys()=={'schemaVersion','kind','centered','legacy'}
        assert [ref['id'] for ref in reference_json['centered']]==['268']
        assert reference_json['legacy']==pack['references']
        with app.expect_download() as backup:
            app.locator('#backupOut').click()
        plan_backup=json.loads(backup.value.path().read_bytes())
        assert plan_backup['stock']=={'701':0,'7020':None} and len(plan_backup['individuals'])==1
        assert set(plan_backup)=={'schemaVersion','stock','individuals','qp'}
        plan_backup['individuals'][0]['appendTargets'][4]=9
        plan_backup['individuals'][0]['append'][0]=0
        app.once('dialog',lambda d:d.accept())
        app.locator('#backupIn').set_input_files({'name':'backup.json','mimeType':'application/json','buffer':json.dumps(plan_backup).encode()})
        expect(app.locator('#settingsStatus')).to_have_text('計画を読み込みました。')
        app.locator('#closeSettings').click()
        expect(app.get_by_label('アペンドスキル 5 目標')).to_have_value('9')
        append_current=app.get_by_label('アペンドスキル 1 現在')
        expect(append_current).to_have_value('0')
        expect(append_current.locator('option:checked')).to_have_text('－')
        app.set_viewport_size({'width':375,'height':812})
        for target in ['import','review','goals','results']:
            app.locator(f'a[data-view="{target}"]').click()
            expect(app.locator(f'#{target}')).to_be_visible()
            assert app.evaluate('document.documentElement.scrollWidth===innerWidth'),target
        saved_face_count=app.evaluate("""async ref => {
            const {emptyLearning}=await import('./workflow-images.js');
            const {readWorkflow}=await import('./workflow-data.js');
            const {applyVerifiedLearning}=await import('./verification-learning.js');
            await applyVerifiedLearning({...emptyLearning(), legacyServants:[ref], items:[{...ref,id:'701'}]});
            const {learning}=await readWorkflow();
            return learning.servants.length+learning.legacyServants.length;
        }""",pack['references'][0])
        assert saved_face_count>0
        app.locator('#settings').click()
        app.once('dialog',lambda d:d.accept())
        app.locator('#deleteSaved').click()
        expect(app.locator('#settingsStatus')).to_have_text('保存データを削除しました。')
        app.reload()
        app.locator('a[data-view="goals"]').click()
        expect(app.locator('#goalServant')).to_be_disabled()
        assert app.evaluate("""async count => {
            const {readWorkflow}=await import('./workflow-data.js');
            const {readVerifiedLearning}=await import('./verification-learning.js');
            const {learning}=await readWorkflow(), verified=await readVerifiedLearning();
            return learning.servants.length+learning.legacyServants.length>=count
                && verified.legacyServants.some(ref=>ref.id==='268') && verified.items.length===0;
        }""",saved_face_count)
        app.locator('a[data-view="import"]').click()
        widescreen=app.evaluate("""async labelPng => {
            const label=new Image();
            label.src='data:image/png;base64,'+labelPng;
            await label.decode();
            const image=document.createElement('canvas');
            image.width=1258; image.height=707;
            const ctx=image.getContext('2d');
            ctx.fillStyle='#162a4a'; ctx.fillRect(0,0,1257,707);
            ctx.font='25px Arial'; ctx.textAlign='right';
            for (const [x, value] of [[180,'98'],[616,'56']]) {
                ctx.fillStyle='#cec6a5';ctx.fillRect(x,114,420,126);
                ctx.fillStyle='#435b83';ctx.fillRect(x+130,165,278,65);
                ctx.fillStyle='#fff';ctx.fillText(value,x+361,216);
                ctx.drawImage(label,x+137,119);
            }
            return image.toDataURL().split(',')[1];
        }""",ITEM_LABEL_PNG)
        app.locator('#screenshots').set_input_files({'name':'16-9-items.png','mimeType':'image/png','buffer':base64.b64decode(widescreen)})
        expect(app.locator('#captures')).to_contain_text('素材所持数')
        app.locator('#openReview').click()
        expect(app.locator('#reviewTable')).to_contain_text('98')
        expect(app.locator('#reviewTable')).to_contain_text('56')
        expect(app.locator('#reviewTable').get_by_alt_text('素材アイコンの切り出し').first).to_be_visible()
        expect(app.locator('#reviewTable').get_by_alt_text('所持数の切り出し').first).to_be_visible()
        expect(app.locator('#reviewTable .table-row-button').first).to_have_text('架空の素材（候補）',timeout=25000)
        app.locator('#reviewTable tbody button').first.click()
        expect(app.locator('#rowEditor').get_by_alt_text('所持数の切り出し')).to_be_visible()
        expect(app.get_by_label('所持数',exact=True)).to_have_value('98')
        expect(app.get_by_label('素材',exact=True)).to_have_value('架空の素材')
        expect(app.get_by_label('素材の候補',exact=True)).to_have_value('701')
        app.locator('#closeEditor').click()
        app.locator('#settings').click()
        app.get_by_text('サーヴァント識別データ',exact=True).click()
        app.locator('#servantFacesIn').set_input_files({'name':'f_1001002.png','mimeType':'image/png','buffer':png(size=128)})
        expect(app.locator('#servantRefsStatus')).to_contain_text('1件追加')
        with app.expect_download() as imported_face:
            app.locator('#servantRefsOut').click()
        saved_faces=json.loads(imported_face.value.path().read_bytes())['centered']
        assert any(face['id']=='268' and face['variant'].startswith('face-icon:') for face in saved_faces)

        # Dedicated verification page: input independent answers, export, then resume with the same files.
        routes['/export/JP/nice_item.json'].extend([
            {'id':702,'name':'共通の素材　','type':'item'},
            {'id':703,'name':'共通の素材','type':'item'},
        ])
        verification=workflow.new_page()
        verification.on('pageerror',lambda e:errors.append(str(e)))
        verification.set_viewport_size({'width':375,'height':812})
        verification.goto(origin+'/dist/verification.html')
        verification.get_by_text('照合・検証の設定',exact=True).click()
        verification.locator('#auditStartBlank').check()
        verification.locator('#auditScreenshots').set_input_files([synthetic,plain])
        expect(verification.locator('#auditStatus')).to_contain_text('2枚を追加')
        normal_section=audit_image(verification,synthetic['name'])
        expect(normal_section.locator('[data-audit="detection"]')).to_contain_text('通常スキルでカード')
        expect(normal_section.locator('.audit-readout:visible')).to_have_count(0)
        normal_section.locator('[data-audit="screen"]').select_option('normal')
        card=normal_section.locator('.audit-card').first
        expect(card.locator('.audit-card-source')).to_have_text(synthetic['name'])
        expect(card.get_by_label('スキル1')).to_have_value('')
        servant_choice=verification.locator('#auditNames option[value="268 検証サーヴァント"]')
        expect(servant_choice).to_have_text('268 検証サーヴァント')
        card.get_by_label('画像に写っているサーヴァント').fill(servant_choice.get_attribute('value'))
        card.get_by_label('スキル1').fill('0')
        card.get_by_label('スキル1').press('Enter')
        expect(card.get_by_label('スキル2')).to_be_focused()
        card.get_by_label('スキル2').fill('10')
        card.get_by_label('スキル2').press('Enter')
        expect(normal_section.locator('[data-audit="show-read"]')).to_be_disabled()
        assert verification.evaluate('document.documentElement.scrollWidth===innerWidth')
        with verification.expect_download() as exported_truth:
            verification.locator('#auditTruthOut').click()
        original_truth=exported_truth.value.path().read_bytes()
        truth_row=json.loads(original_truth)['images'][0]['cards'][0]
        assert truth_row['servant']=='268' and truth_row['levels']==[0,10,None]
        assert b'data:image' not in original_truth and b'cards.png' not in original_truth
        with verification.expect_download() as exported_report:
            verification.locator('#auditReportOut').click()
        results=json.loads(exported_report.value.path().read_bytes())
        assert len(results['images'])==2 and results['images'][0]['cards'][0]['servant'] is None
        with verification.expect_download() as exported_summary:
            verification.locator('#auditSummaryOut').click()
        summary_export=json.loads(exported_summary.value.path().read_bytes())
        assert summary_export['splits']['holdout']['servant']['blank']==1
        assert summary_export['splits']['holdout']['servantAssigned']['blank']==1
        expect(verification.locator('#auditSummary')).to_contain_text('比較できた画像 1／1枚')
        expect(verification.locator('#auditSummary')).to_contain_text('サーヴァント名（第1候補）')
        expect(verification.locator('#auditSummary')).to_contain_text('サーヴァント名（自動判定）')
        assert isinstance(results['images'][0]['elapsedMs'],int)
        for image in results['images']:
            image.pop('elapsedMs',None)
        verification.get_by_text('前回の読み取り結果と比較',exact=True).click()
        verification.locator('#auditBaselineIn').set_input_files({
            'name':'previous-results.json','mimeType':'application/json','buffer':json.dumps(results).encode()
        })
        expect(verification.locator('#auditBaseline')).to_contain_text('比較できた画像')
        expect(verification.locator('#auditBaseline')).to_contain_text('画像解析時間')
        assert verification.evaluate('document.documentElement.scrollWidth===innerWidth')
        with verification.expect_download() as compared_summary:
            verification.locator('#auditSummaryOut').click()
        assert json.loads(compared_summary.value.path().read_bytes())['previousVersion']['images']==1
        verification.reload()
        verification.locator('#auditTruthIn').set_input_files({'name':'truth.json','mimeType':'application/json','buffer':original_truth})
        expect(verification.locator('#auditStatus')).to_contain_text('1枚分')
        verification.locator('#auditScreenshots').set_input_files(synthetic)
        expect(normal_section.locator('.audit-card').first.get_by_label('スキル1')).to_have_value('－')
        expect(normal_section.locator('.audit-card').first.get_by_label('スキル2')).to_have_value('10')
        verification.locator('#auditScreenshots').set_input_files(sample)
        append_section=audit_image(verification,sample['name'])
        expect(verification.locator('.audit-image')).to_have_count(2)
        expect(normal_section.locator('.audit-card').first.get_by_label('スキル2')).to_have_value('10')
        append_section.locator('[data-audit="screen"]').select_option('append')
        expect(append_section.locator('[data-audit="detection"]')).to_contain_text('アペンドスキルでカード')
        append_editor=audit_repair(verification,append_section.locator('.audit-card').first)
        expect(append_editor.get_by_label('スキル5')).to_be_enabled()
        append_editor.get_by_role('button',name='戻る').click()
        expect(append_section.locator('.audit-card-source').first).to_have_text(sample['name'])
        expect(verification.get_by_role('navigation',name='画像へ移動').get_by_role('link',name=sample['name'])).to_be_visible()
        append_section.locator('.audit-crop').first.click()
        expect(verification.locator('#auditZoom')).to_be_visible()
        verification.get_by_role('button',name='閉じる').click()
        expect(verification.locator('#auditZoom')).not_to_be_visible()

        # A correct zero balance is distinct from an empty quantity, and material OCR stays local.
        verification_items={'name':'verification-items.png','mimeType':'image/png','buffer':base64.b64decode(widescreen)}
        verification.locator('#auditScreenshots').set_input_files(verification_items)
        item_section=audit_image(verification,verification_items['name'])
        expect(item_section.locator('[data-audit="detection"]')).to_contain_text('素材所持数でカード')
        expect(item_section.locator('[data-audit="screen"]')).to_have_value('items')
        expect(verification.locator('#auditMaterials option',has_text='架空の素材')).to_have_count(1)
        item_card=item_section.locator('.audit-card').first
        expect(item_card.locator('.audit-overview h3')).to_have_text('架空の素材',timeout=25000)
        expect(item_card.locator('.audit-value')).to_have_text('98個')
        expect(item_section.locator('[data-audit="candidate-status"]')).to_contain_text('名前 2/2件',timeout=25000)
        item_editor=audit_repair(verification,item_card)
        item_editor.get_by_label('画像に写っている所持数').fill('0')
        item_editor.get_by_role('button',name='戻る').click()
        item_sha=hashlib.sha256(verification_items['buffer']).hexdigest()
        draft_key=f'fgo-reading-draft-v1/{item_sha}'
        assert verification.evaluate('key => localStorage.getItem(key)',draft_key) is None
        legacy_draft=json.dumps({'answer':{'sha':item_sha,'screen':'items','split':'holdout','cards':[],'missed':0},
                                 'pending':True,'cards':[]})
        verification.evaluate('([key,value]) => localStorage.setItem(key,value)',[draft_key,legacy_draft])
        resumed_verification=workflow.new_page()
        resumed_verification.goto(origin+'/dist/verification.html')
        resumed_verification.locator('#auditScreenshots').set_input_files(verification_items)
        expect(resumed_verification.locator('#auditStatus')).to_contain_text('1枚を追加')
        expect(resumed_verification.locator('.audit-card').first.locator('.audit-value')).to_have_text('98個')
        expect(resumed_verification.locator('#auditTruthOut')).to_be_disabled()
        assert resumed_verification.evaluate('key => localStorage.getItem(key)',draft_key)==legacy_draft
        resumed_verification.close()
        item_section.get_by_text('この画像の検証設定',exact=True).click()
        item_section.locator('[data-audit="show-read"]').check()
        expect(item_section.locator('.audit-readout').first).to_contain_text('素材名：架空の素材',timeout=25000)
        expect(item_section.locator('.audit-readout').first).to_contain_text('所持数：98')
        expect(append_section.locator('.audit-readout:visible')).to_have_count(0)
        expect(item_card.locator('.audit-value')).to_have_text('0個')
        expect(verification.locator('#auditMaterials option',has_text='共通の素材')).to_have_count(2)
        selected_material=verification.locator('#auditMaterials option[value="共通の素材（No.703）"]')
        next_item=item_section.locator('.audit-card').nth(1)
        next_editor=audit_repair(verification,next_item)
        chosen_field=next_editor.get_by_label('画像に写っている素材名')
        chosen_field.fill('共通の素材')
        chosen_field.press('Tab')
        assert '同名の素材' in chosen_field.evaluate('input => input.validationMessage')
        chosen_field.fill(selected_material.get_attribute('value'))
        chosen_field.press('Tab')
        assert chosen_field.evaluate('input => input.validity.valid')
        next_editor.get_by_role('button',name='戻る').click()
        item_card.locator('.audit-confirm-card').click()
        expect(item_card.locator('.audit-confirm-card')).to_have_count(0)
        expect(item_card).to_be_hidden()
        expect(next_item.locator('.audit-confirm-card')).to_be_focused()
        expect(verification.get_by_role('tab',name='確認済み 1件')).to_be_visible()
        next_editor=audit_repair(verification,next_item)
        chosen_field=next_editor.get_by_label('画像に写っている素材名')
        expect(chosen_field).to_have_value(selected_material.get_attribute('value'))
        next_editor.get_by_role('button',name='戻る').click()
        item_section.locator('[data-audit="confirm"]').click()
        with verification.expect_download() as item_truth:
            verification.locator('#auditSaveTop').click()
        saved_images=json.loads(item_truth.value.path().read_bytes())['images']
        assert json.loads(original_truth)['images'][0] in saved_images
        expect(verification.locator('#auditTruthOut')).to_contain_text(f'（{len(saved_images)}枚）')
        item_values=next(image for image in saved_images if image['screen']=='items')['cards']
        assert item_values[0]['item']=='701' and item_values[0]['count']==0 and item_values[1]['item']=='703'
        with verification.expect_download() as item_report:
            verification.locator('#auditReportOut').click()
        read_item=next(image for image in json.loads(item_report.value.path().read_bytes())['images'] if image['screen']=='items')['cards'][0]
        assert read_item['candidates']==['701'] and read_item['count']==98
        with verification.expect_download() as item_summary:
            verification.locator('#auditSummaryOut').click()
        material_summary=json.loads(item_summary.value.path().read_bytes())['splits']['tuning']
        assert material_summary['material']['correct']>=1 and material_summary['quantities']['wrong']==1,material_summary

        # The default review uses saved faces and reads dashes before any local number training.
        locked_grid=verification.evaluate("""async () => {
            const {imageDigest,addLocalReference}=await import('./local-references.js');
            const {inspectScreenshot,loadLearning}=await import('./workflow-images.js');
            const {readWorkflow,saveWorkflow}=await import('./workflow-data.js');
            const canvas=document.createElement('canvas');
            canvas.width=1536; canvas.height=707;
            const ctx=canvas.getContext('2d');
            ctx.fillStyle='#132c63'; ctx.fillRect(0,0,1536,707);
            for(let col=0;col<8;col++){
                const x=Math.floor(232+137.2*col);
                ctx.fillStyle='#a9a4de'; ctx.fillRect(x,190,122,130);
                ctx.fillStyle='#172039'; ctx.fillRect(x+4,198,114,114);
                ctx.fillStyle='#d9a45d'; ctx.fillRect(x+23,226,32,18);
                ctx.fillStyle='#459afa'; ctx.fillRect(x+62,235,27,16);
                if(col===7) continue;
                ctx.fillStyle='#fff'; ctx.strokeStyle='#fff'; ctx.lineWidth=1.6;
                for(let slot=0;slot<5;slot++){
                    const center=x+110-(4-slot)*18.5;
                    ctx.fillRect(Math.round(center)-3,277,7,2);
                    if(slot<4){ctx.beginPath();ctx.moveTo(center+8,280);ctx.lineTo(center+12,274);ctx.stroke();}
                }
            }
            const original=new File([await new Promise(resolve=>canvas.toBlob(resolve))],'reference.png');
            const sha=await imageDigest(original);
            const {plan,learning}=await readWorkflow();
            const pack=loadLearning(learning);
            const {rows}=await inspectScreenshot(original,sha,pack,'append');
            pack.servants=addLocalReference(pack.servants,'139',rows[0].portrait.centered,sha,0,0);
            await saveWorkflow(plan,pack);
            ctx.fillStyle='#df6700'; ctx.fillRect(0,0,6,6);
            return canvas.toDataURL().split(',')[1];
        }""")
        verification.locator('#auditScreenshots').set_input_files({
            'name':'locked-append.png','mimeType':'image/png','buffer':base64.b64decode(locked_grid)
        })
        locked_section=audit_image(verification,'locked-append.png')
        expect(locked_section.locator('[data-audit="screen"]')).to_have_value('append')
        locked_card=locked_section.locator('.audit-card').first
        expect(locked_card.locator('.audit-overview h3')).to_contain_text('テスト139')
        expect(locked_card.locator('.audit-value').first).to_have_text('－')
        expect(locked_card.get_by_alt_text('スクショのスキルレベル')).to_be_visible()
        expect(locked_section.locator('.audit-card').last.locator('.audit-value').first).to_have_text('要確認')
        assert verification.evaluate('document.documentElement.scrollWidth===innerWidth')
        # Built-in templates distinguish the footless numerals, a dash, and background on the default review page.
        ten_grid=verification.evaluate("""() => {
            const canvas = document.createElement('canvas');
            canvas.width=1536; canvas.height=707;
            const ctx=canvas.getContext('2d');
            ctx.fillStyle='#132c63'; ctx.fillRect(0,0,1536,707);
            for (let col=0; col<7; col++) {
                const x=Math.floor(211+130.8*col);
                ctx.fillStyle='#a9a4de'; ctx.fillRect(x,190,116,125);
                ctx.fillStyle='#172039'; ctx.fillRect(x+4,195,108,115);
                if (col===0) {
                    ctx.fillStyle='#9878c2'; ctx.fillRect(x+24,214,31,19);
                    ctx.fillStyle='#de8b38'; ctx.fillRect(x+61,231,29,14);
                }
                if (col===6) continue;
                if (col===1) {
                    ctx.strokeStyle='#fff'; ctx.lineWidth=1.8;
                    for (const slash of [x+78,x+95]) {
                        ctx.beginPath(); ctx.moveTo(slash-2,278); ctx.lineTo(slash+2,268); ctx.stroke();
                    }
                    ctx.strokeStyle='#ffe341';
                    ctx.beginPath(); ctx.moveTo(x+67,270.5); ctx.lineTo(x+70,267.5);
                    ctx.lineTo(x+70,277.5); ctx.stroke();
                    ctx.beginPath(); ctx.ellipse(x+86.5,270.5,2.6,2.7,0,0,Math.PI*2); ctx.stroke();
                    ctx.beginPath(); ctx.moveTo(x+89,270.5); ctx.quadraticCurveTo(x+90,279,x+84.5,277); ctx.stroke();
                    ctx.fillStyle='#fff'; ctx.fillRect(x+101,271,5,2);
                    continue;
                }
                ctx.fillStyle='#fff'; ctx.strokeStyle='#fff'; ctx.lineWidth=2;
                for (const center of [x+51, x+77, x+104]) {
                    ctx.beginPath();
                    ctx.moveTo(center-11,270);
                    ctx.lineTo(center-7,267);
                    ctx.lineTo(center-7,278);
                    ctx.lineTo(center-10,278);
                    ctx.lineTo(center-10,272);
                    ctx.lineTo(center-11,272);
                    ctx.fill();
                    ctx.beginPath();
                    ctx.ellipse(center,272.5,3.3,4.5,0,0,Math.PI*2);
                    ctx.stroke();
                }
                if (col===2) {
                    ctx.fillRect(x+64,272,4,10);
                    ctx.fillRect(x+72,272,2,8);
                }
                for (const slash of [x+60,x+86]) {
                    ctx.beginPath();ctx.moveTo(slash-2,278);ctx.lineTo(slash+2,268);ctx.stroke();
                }
            }
            ctx.drawImage(canvas,0,182,1120,142,0,321,1120,142);
            ctx.drawImage(canvas,205,182,128,142,205,460,128,142);
            return canvas.toDataURL().split(',')[1];
        }""")
        assert verification.evaluate("""async data => {
            const {inspectScreenshot,loadLearning}=await import('./workflow-images.js');
            const {addOutlineExamples,trainOutlinedRow}=await import('./outlined-numbers.js');
            const {readWorkflow,saveWorkflow}=await import('./workflow-data.js');
            const file=new File([Uint8Array.from(atob(data),x=>x.charCodeAt(0))],'normal-numerals.png');
            const sha='a'.repeat(64), {plan, learning}=await readWorkflow();
            const pack=loadLearning(learning);
            const {rows}=await inspectScreenshot(file,sha,pack,'normal');
            pack.normal=addOutlineExamples(pack.normal,trainOutlinedRow(rows[1].outline,'normal',[4,4,0]));
            const trained=await inspectScreenshot(file,sha,pack,'normal');
            if (!trained.rows[1].values.includes(4)) return false;
            await saveWorkflow(plan,pack);
            return true;
        }""",ten_grid)
        verification.locator('#auditScreenshots').set_input_files({
            'name':'normal-numerals.png','mimeType':'image/png','buffer':base64.b64decode(ten_grid)
        })
        numerals=audit_image(verification,'normal-numerals.png')
        expect(numerals.locator('[data-audit="screen"]')).to_have_value('normal')
        expect(numerals.locator('.audit-card')).to_have_count(15)
        for index,values in [(0,['10']*3),(1,['1','9','－']),(2,['10']*3),(6,['要確認']*3),(14,['10']*3)]:
            expect(numerals.locator('.audit-card').nth(index).locator('.audit-value')).to_have_text(values)
        plan_before=verification.evaluate("""async () =>
            (await (await import('./workflow-data.js')).readWorkflow()).plan""")
        edit_numeral=audit_repair(verification,numerals.locator('.audit-card').first)
        named=edit_numeral.get_by_label('画像に写っているサーヴァント')
        named.fill('137')
        named.press('Tab')
        edit_numeral.get_by_role('button',name='戻る').click()
        numerals.locator('[data-audit="confirm"]').click()
        # The planner already has a different file with the same card open.
        isolated=workflow.new_page()
        isolated.on('pageerror',lambda e:errors.append(str(e)))
        isolated.goto(origin+'/dist/index.html')
        expect(isolated.locator('#pick')).to_be_enabled()
        data=base64.b64decode(ten_grid)
        metadata=b'test\0different screenshot'
        block=b'tEXt'+metadata
        different=data[:-12]+struct.pack('>I',len(metadata))+block+struct.pack('>I',zlib.crc32(block)&0xffffffff)+data[-12:]
        isolated.locator('#screenshots').set_input_files({
            'name':'new-screenshot.png','mimeType':'image/png','buffer':different
        })
        expect(isolated.locator('#intakeStatus')).to_contain_text('1枚を追加')
        isolated.locator('#openReview').click()
        expect(isolated.locator('#reviewTable')).not_to_contain_text('テスト137')
        saved_examples=verification.evaluate("""async () =>
            (await (await import('./verification-learning.js')).readVerifiedLearning())""")
        with verification.expect_download() as exported_examples:
            verification.locator('#auditExamplesOut').click()
        expect(verification.locator('#auditApplyStatus')).to_contain_text('読み取り用データを書き出しました',timeout=15000)
        samples=exported_examples.value.path().read_bytes()
        assert verification.evaluate("""async () =>
            (await (await import('./verification-learning.js')).readVerifiedLearning())""")==saved_examples
        expect(isolated.locator('#reviewTable')).not_to_contain_text('テスト137')
        settings_page=workflow.new_page()
        settings_page.goto(origin+'/dist/index.html')
        expect(settings_page.locator('#pick')).to_be_enabled()
        settings_page.locator('#settings').click()
        settings_page.locator('#readingExamplesIn').set_input_files({
            'name':'examples.json','mimeType':'application/json','buffer':samples
        })
        expect(settings_page.locator('#readingExamplesStatus')).to_contain_text('読み取り用データを適用しました')
        expect(isolated.locator('#reviewTable')).to_contain_text('テスト137',timeout=15000)
        verified=verification.evaluate("""async () =>
            (await (await import('./verification-learning.js')).readVerifiedLearning())""")
        training_sha=json.loads(original_truth)['images'][0]['sha']
        assert any(ref['id']=='137' for ref in verified['servants'])
        assert all(ref['sourceSha256']!=training_sha for ref in verified['servants'])
        assert {example['level'] for example in verified['normal']['examples']} >= {0,1,9,10}
        assert {ref['id'] for ref in verified['items']} >= {'701','703'}
        settings_page.close()
        assert verification.evaluate("""async () =>
            (await (await import('./workflow-data.js')).readWorkflow()).plan""")==plan_before
        # A newly loaded planner also uses the stored references.
        isolated.locator('a[data-view="import"]').click()
        isolated.reload()
        expect(isolated.locator('#pick')).to_be_enabled()
        isolated.locator('#screenshots').set_input_files({
            'name':'new-screenshot.png','mimeType':'image/png','buffer':different
        })
        expect(isolated.locator('#intakeStatus')).to_contain_text('1枚を追加')
        isolated.locator('#openReview').click()
        expect(isolated.locator('#reviewTable')).to_contain_text('テスト137',timeout=15000)
        print('PASS verifier ignores saved digit examples and drafts; explicit main import updates faces across tabs')
        def duplicate_grid(index):
            block=b'tEXt'+f'test\0bulk screenshot {index}'.encode()
            buffer=data[:-12]+struct.pack('>I',len(block)-4)+block+struct.pack('>I',zlib.crc32(block)&0xffffffff)+data[-12:]
            return {'name':f'batch-{index}.png','mimeType':'image/png','buffer':buffer}
        unified=workflow.new_page()
        unified.set_viewport_size({'width':375,'height':812})
        unified.goto(origin+'/dist/verification.html')
        last_filename='source-'+'longfilename'*7+'.png'
        verification_batch=[duplicate_grid(index) for index in range(14)]
        verification_batch[-1]['name']=last_filename
        unified.locator('#auditScreenshots').set_input_files(verification_batch)
        expect(unified.locator('.audit-image')).to_have_count(14,timeout=60000)
        expect(unified.locator('.audit-card')).to_have_count(14*15)
        first_card=audit_image(unified,'batch-0.png').locator('.audit-card').first
        first_editor=audit_repair(unified,first_card)
        first_editor.get_by_label('スキル1').fill('3')
        first_editor.get_by_role('button',name='戻る').click()
        first_card.evaluate('(card) => { window.previousImageCard = card; }')
        unified.get_by_role('link',name=last_filename,exact=True).click()
        last_section=audit_image(unified,last_filename)
        expect(last_section.locator('.audit-card-source').first).to_have_text(last_filename)
        last_section.locator('[data-audit="confirm"]').click()
        expect(first_card.locator('.audit-value').first).to_have_text('3')
        assert first_card.evaluate('card => card === window.previousImageCard')
        assert unified.evaluate('document.documentElement.scrollWidth===innerWidth')
        with unified.expect_download() as selected_truth:
            unified.locator('#auditTruthOut').click()
        assert [image['sha'] for image in json.loads(selected_truth.value.path().read_bytes())['images']]==[
            hashlib.sha256(verification_batch[-1]['buffer']).hexdigest()
        ]
        unified.close()
        print('PASS 14 images share one verification page, with filenames and confirmation scoped to each image')
        with isolated.expect_file_chooser() as bulk:
            isolated.locator('#moreScreenshots').click()
        bulk.value.set_files([duplicate_grid(index) for index in range(14)])
        expect(isolated.locator('#reviewStatus')).to_contain_text('14枚を追加',timeout=60000)
        expect(isolated.locator('#captures article')).to_have_count(15)
        duplicate_servant=isolated.locator('#reviewTable tbody tr').filter(has=isolated.locator('.table-row-button',has_text='テスト137'))
        expect(duplicate_servant).to_have_count(1)
        expect(duplicate_servant.locator('.read-levels')).to_have_text('101010')
        duplicate_servant.locator('.table-row-button').click()
        isolated.get_by_label('通常スキル 3',exact=True).select_option('1')
        isolated.get_by_role('button',name='この内容で確定').click()
        expect(duplicate_servant.locator('.read-levels')).to_have_text('101010')
        isolated.locator('a[data-view="goals"]').click()
        isolated.locator('#addServant').click()
        isolated.get_by_label('サーヴァント',exact=True).fill('268')
        isolated.get_by_role('button',name='この内容で確定').click()
        expect(isolated.locator('#goalServant option')).to_have_text(['剣 検証サーヴァント','弓 テスト137'])
        isolated.locator('#goalServant').select_option('137')
        expect(isolated.get_by_label('通常スキル 3 現在')).to_have_value('10')
        isolated.locator('#calculate').click()
        expect(isolated.locator('#resultData li').filter(has_text='テスト137')).to_have_text('弓 テスト137 · 0 QP')
        isolated.locator('a[data-view="review"]').click()
        print('PASS 14 screenshots in one batch and maximum duplicate skill levels in review and calculation')
        with isolated.expect_file_chooser() as append_image:
            isolated.locator('#moreScreenshots').click()
        append_image.value.set_files({'name':'append-name.png','mimeType':'image/png','buffer':base64.b64decode(locked_grid)})
        expect(isolated.locator('#reviewStatus')).to_contain_text('1枚を追加')
        isolated.locator('#reviewTabs button[data-kind="append"]').click()
        append_row=isolated.locator('#reviewTable tbody tr').filter(has_text='テスト139')
        expect(append_row.locator('.table-row-button')).to_have_text('テスト139')
        expect(append_row.locator('.review-confirm')).to_have_count(0)
        isolated.locator('#reviewTabs button[data-kind="items"]').click()
        expect(isolated.locator('#reviewCounts')).to_have_text('要確認 0件 ／ 全0件')
        isolated.locator('#reviewTabs button[data-kind="append"]').click()
        isolated.locator('a[data-view="import"]').click()
        mixed_items=isolated.evaluate("""async encoded => {
            const image = new Image();
            image.src = 'data:image/png;base64,' + encoded;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.width;
            canvas.height = image.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(image, 0, 0);
            ctx.drawImage(image, 616, 114, 420, 126, 180, 255, 420, 126);
            ctx.fillStyle = '#435b83';
            ctx.fillRect(310, 165, 278, 65);
            ctx.fillStyle = '#cec6a5';
            ctx.fillRect(746, 115, 278, 50);
            ctx.fillStyle = '#2fadcf';
            ctx.fillRect(625, 125, 98, 100);
            ctx.fillStyle = '#7537a2';
            ctx.fillRect(188, 265, 98, 100);
            const mixed = canvas.toDataURL().split(',')[1];
            const bytes = Uint8Array.from(atob(mixed), byte => byte.charCodeAt(0));
            const file = new File([bytes], 'mixed-items.png');
            const {imageDigest} = await import('./local-references.js');
            const {inspectScreenshot, emptyLearning} = await import('./workflow-images.js');
            const {applyVerifiedLearning} = await import('./verification-learning.js');
            const sha = await imageDigest(file);
            const first = (await inspectScreenshot(file, sha, emptyLearning(), 'items')).rows[0];
            await applyVerifiedLearning({...emptyLearning(), items: [
                {id:'701', label:'701', variant:first.key, sourceSha256:sha, feature:first.icon}
            ]});
            return mixed;
        }""",widescreen)
        isolated.locator('#screenshots').set_input_files({
            'name':'mixed-items.png','mimeType':'image/png','buffer':base64.b64decode(mixed_items)
        })
        expect(isolated.locator('#reviewNavUpdate')).to_be_visible()
        isolated.locator('a[data-view="review"]').click()
        items_tab=isolated.locator('#reviewTabs button[data-kind="items"]')
        expect(items_tab).to_have_attribute('aria-pressed','false')
        expect(items_tab).to_have_attribute('aria-label',re.compile('うち追加'))
        items_tab.click()
        expect(isolated.locator('#reviewUpdates')).to_contain_text('あとから要確認になった項目')
        review_items=isolated.locator('#reviewTable tbody tr')
        expect(review_items).to_have_count(3)
        expect(review_items.first.locator('.review-added')).to_have_text('追加')
        expect(review_items.last.locator('td').nth(1)).to_have_text('')
        expect(review_items.locator('.table-row-button')).to_have_text(
            ['素材を選ぶ','架空の素材（候補）','架空の素材'],timeout=25000)
        expect(review_items.nth(1).locator('.flag.review')).to_have_css('background-color','rgb(179, 38, 30)')
        expect(review_items.last.locator('.review-missing')).to_have_text('所持数未読')
        review_items.nth(1).locator('.review-operations').get_by_role('button',name='「架空の素材」で名前を確定').click()
        expect(isolated.locator('#rowEditor')).to_be_hidden()
        expect(review_items.locator('.table-row-button')).to_have_text(['素材を選ぶ','架空の素材'])
        print('PASS review puts items without a name candidate before candidate-only and missing-quantity rows')
        face_root=asset_host+'/JP/Faces/'
        atlas_catalog={'schemaVersion':1,'servants':{
            '268':['f_1001000.png','f_1001001.png','f_10013000.png'],
            '137':['f_2001000.png','f_2001001.png'],
        }}
        atlas_faces.update({
            face_root+'f_1001000.png':png(size=128),
            face_root+'f_1001001.png':png(variant=1,size=128),
            face_root+'f_10013000.png':png(variant=2,size=128),
            face_root+'f_2001000.png':png(size=128),
            face_root+'f_2001001.png':None,
        })
        start=len(api_calls)
        def import_for_atlas():
            isolated.locator('a[data-view="import"]').click()
            isolated.reload()
            expect(isolated.locator('#pick')).to_be_enabled()
            isolated.locator('#screenshots').set_input_files(synthetic)
            expect(isolated.locator('#openReview')).to_be_enabled()
            isolated.locator('#openReview').click()
        import_for_atlas()
        expect(isolated.locator('#atlasFaceStatus')).to_contain_text('顔見本1枚を取得できませんでした。')
        images=[url for _,url,_ in api_calls[start:] if url.startswith(face_root)]
        assert sorted(images)==sorted(atlas_faces),images
        atlas_faces[face_root+'f_2001001.png']=png(variant=1,size=128)
        start=len(api_calls)
        isolated.locator('#atlasFaceRetry').click()
        expect(isolated.locator('#atlasFaceStatus')).to_contain_text('Atlas Academyの顔見本を読み込みました。')
        assert [url for _,url,_ in api_calls[start:] if url.startswith(face_root)]==[face_root+'f_2001001.png']
        start=len(api_calls)
        import_for_atlas()
        expect(isolated.locator('#atlasFaceStatus')).to_contain_text('Atlas Academyの顔見本を読み込みました。')
        assert not [url for _,url,_ in api_calls[start:] if url.startswith(face_root)]
        assert isolated.evaluate("""async () => {
            const {readWorkflow}=await import('./workflow-data.js');
            return !(await readWorkflow()).learning.servants.some(ref=>ref.variant.startsWith('atlas-face:'));
        }""")
        isolated.locator('#settings').click()
        isolated.once('dialog',lambda d:d.accept())
        isolated.locator('#deleteSaved').click()
        expect(isolated.locator('#settingsStatus')).to_have_text('保存データを削除しました。')
        start=len(api_calls)
        isolated.reload()
        expect(isolated.locator('#importAtlasFaceStatus')).to_contain_text('Atlas Academyの顔見本を読み込みました。')
        assert not [url for _,url,_ in api_calls[start:] if url.startswith(face_root)]
        print('PASS Atlas gallery fetches ascensions and costumes automatically, retries failures and restores its own cache')
        matching_atlas_face=isolated.evaluate("""async encoded => {
            const {inspectScreenshot, emptyLearning} = await import('./workflow-images.js');
            const {atlasPortraitRegion, portraitRegion} = await import('./servant-references.js');
            const bytes = Uint8Array.from(atob(encoded), byte => byte.charCodeAt(0));
            const file = new File([bytes], 'atlas-match.png');
            const {rows} = await inspectScreenshot(file, '0'.repeat(64), emptyLearning(), 'normal');
            const portrait = await createImageBitmap(file);
            const crop = portraitRegion(rows[0].bounds);
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 128;
            const {x,y,w,h} = atlasPortraitRegion(canvas.width);
            canvas.getContext('2d').drawImage(portrait,crop.x,crop.y,crop.w,crop.h,x,y,w,h);
            portrait.close();
            return canvas.toDataURL().split(',')[1];
        }""",base64.b64encode(synthetic['buffer']).decode())
        sample_inventory=isolated.evaluate("""async encoded => {
            const image=new Image();
            image.src='data:image/png;base64,'+encoded;
            await image.decode();
            const canvas=document.createElement('canvas');
            canvas.width=image.width;
            canvas.height=image.height;
            const ctx=canvas.getContext('2d');
            ctx.drawImage(image,0,0);
            ctx.fillStyle='#02a148';
            ctx.fillRect(185,119,110,116);
            const screenshot=canvas.toDataURL().split(',')[1];
            ctx.fillStyle='#ae2b84';
            ctx.fillRect(185,119,110,116);
            const openerShot=canvas.toDataURL().split(',')[1];
            canvas.width=canvas.height=128;
            ctx.fillStyle='#02a148';
            ctx.fillRect(0,0,128,128);
            const skillIcon=canvas.toDataURL().split(',')[1];
            ctx.fillStyle='#ae2b84';
            ctx.fillRect(0,0,128,128);
            return [screenshot,skillIcon,openerShot,canvas.toDataURL().split(',')[1]];
        }""",widescreen)
        material['icon']=asset_host+'/JP/Items/701.png'
        atlas_faces[material['icon']]=base64.b64decode(sample_inventory[1])
        atlas_directory_blocked=True
        variants=[f'f_{number}.png' for number in range(2002000,2002050)]
        atlas_catalog={'schemaVersion':1,'servants':{'137':variants},
                       'names':{'137':{'name':'カタログの名前','className':'archer'}}}
        atlas_faces.update({face_root+filename:base64.b64decode(matching_atlas_face) for filename in variants[:-1]})
        atlas_faces[face_root+variants[-1]]=None
        sparse_items=[{**material,'id':8100+i,'icon':f'{asset_host}/JP/Items/{8100+i}.png'} for i in range(19)]
        for entry in sparse_items:
            atlas_faces[entry['icon']]=png(size=64) if entry['id'] in {8105,8113} else None
        opener={'id':5000,'name':'クイック・コード・オープナー','type':'skillLvUp','uses':[],
                'background':'gold','icon':asset_host+'/JP/Items/5000.png'}
        atlas_faces[opener['icon']]=base64.b64decode(sample_inventory[3])
        routes['/export/JP/nice_item.json']=[*sparse_items,*routes['/export/JP/nice_item.json'],opener]
        fallback_workflow=b.new_context(viewport={'width':1200,'height':900})
        fallback_workflow.route('**/*',app_route)
        fallback_workflow.add_init_script('AbortSignal.any = undefined; AbortSignal.timeout = undefined; Worker = undefined;')
        fallback_app=fallback_workflow.new_page()
        fallback_app.on('pageerror',lambda e:errors.append(str(e)))
        fallback_app.goto(origin+'/dist/index.html')
        fallback_app.locator('#prepareAtlasFaces').click()
        expect(fallback_app.locator('#importAtlasFaceStatus')).to_contain_text('顔見本1枚を取得できませんでした。')
        expect(fallback_app.locator('#captures article')).to_have_count(0)
        start=len(api_calls)
        fallback_app.reload()
        expect(fallback_app.locator('#importAtlasFaceStatus')).to_contain_text('顔見本1枚を取得できませんでした。')
        assert [url for _,url,_ in api_calls[start:] if url.startswith(face_root)]==[face_root+variants[-1]]
        fallback_app.locator('#screenshots').set_input_files([synthetic, {
            'name':'inventory.png','mimeType':'image/png','buffer':base64.b64decode(sample_inventory[0])
        }])
        expect(fallback_app.locator('#openReview')).to_be_enabled()
        fallback_app.locator('#openReview').click()
        expect(fallback_app.locator('#atlasFaceStatus')).to_contain_text('顔見本1枚を取得できませんでした。')
        expect(fallback_app.locator('#reviewTable .table-row-button').filter(has_text='弓 カタログの名前').first).to_have_text('弓 カタログの名前')
        fallback_app.locator('#reviewTabs button[data-kind="items"]').click()
        item_rows=fallback_app.locator('#reviewTable tbody tr')
        expect(item_rows.locator('.table-row-button')).to_have_text(['素材を選ぶ','架空の素材'],timeout=25000)
        expect(item_rows.last).to_contain_text('自動照合')
        fallback_app.locator('a[data-view="goals"]').click()
        expect(fallback_app.locator('#goalServant')).to_have_value('137')
        expect(fallback_app.locator('#calculate')).to_be_enabled()
        fallback_app.locator('#calculate').click()
        expect(fallback_app.locator('#rowEditor')).to_be_hidden()
        expect(fallback_app.locator('#resultData')).to_contain_text('計算対象 通常スキルのみ')
        expect(fallback_app.locator('#resultData li')).to_contain_text('弓 カタログの名前')
        expect(fallback_app.get_by_label('架空の素材の所持数',exact=True)).to_have_value('98')
        expect(fallback_app.locator('#retryCalculation')).to_have_text('再計算')
        fallback_app.locator('#retryCalculation').click()
        expect(fallback_app.locator('#resultData li')).to_contain_text('弓 カタログの名前')
        assert fallback_app.evaluate("""async () => {
            const {readWorkflow}=await import('./workflow-data.js');
            return !(await readWorkflow()).plan.individuals.length;
        }""")
        fallback_app.locator('a[data-view="review"]').click()
        confirm_name=fallback_app.get_by_role('button',name='「弓 カタログの名前」で名前を確定')
        fallback_app.locator('#reviewTabs button[data-kind="servant"]').click()
        expect(confirm_name).to_have_count(0)
        fallback_app.locator('#reviewTabs button[data-kind="normal"]').click()
        expect(confirm_name).to_have_count(0)
        expect(fallback_app.locator('#reviewTable .table-row-button').filter(has_text='弓 カタログの名前')).to_have_count(1)
        fallback_app.locator('#reviewTabs button[data-kind="items"]').click()
        confirm_material=fallback_app.get_by_role('button',name='「架空の素材」で名前を確定')
        expect(confirm_material).to_have_count(0)
        expect(item_rows.last).to_contain_text('自動照合')
        expect(item_rows.last.locator('td').nth(1)).to_have_text('98')
        with fallback_app.expect_file_chooser() as opener_image:
            fallback_app.locator('#moreScreenshots').click()
        opener_image.value.set_files({'name':'opener.png','mimeType':'image/png','buffer':base64.b64decode(sample_inventory[2])})
        opener_row=item_rows.filter(has_text=opener['name'])
        expect(opener_row).to_contain_text('自動照合')
        expect(opener_row.locator('td').nth(1)).to_have_text('98')
        expect(opener_row.locator('.review-confirm')).to_have_count(0)
        fallback_app.locator('#quickCalculate').click()
        expect(fallback_app.locator('#resultData li')).to_contain_text('弓 カタログの名前')
        expect(fallback_app.locator('#resultData')).not_to_contain_text(opener['name'])
        atlas_verification=fallback_workflow.new_page()
        atlas_verification.goto(origin+'/dist/verification.html')
        atlas_verification.locator('#auditScreenshots').set_input_files(synthetic)
        atlas_editor=audit_repair(atlas_verification,atlas_verification.locator('.audit-card').first)
        expect(atlas_editor.locator('.audit-candidates').get_by_role('button',name='カタログの名前').first).to_be_visible()
        fallback_workflow.close()
        print('PASS Atlas matches calculate without selecting a name, even with the name API unavailable')

        # The checker can finish filling the shared face cache after the main page's download fails.
        shared_workflow=b.new_context(viewport={'width':390,'height':844})
        faces_unavailable=True
        def shared_route(route):
            if faces_unavailable and route.request.url.startswith(face_root):
                route.abort()
            else:
                app_route(route)
        shared_workflow.route('**/*',shared_route)
        shared_main=shared_workflow.new_page()
        shared_main.goto(origin+'/dist/index.html')
        expect(shared_main.locator('#pick')).to_be_enabled()
        shared_main.locator('#screenshots').set_input_files(synthetic)
        expect(shared_main.locator('#openReview')).to_be_enabled()
        shared_main.locator('#openReview').click()
        expect(shared_main.locator('#atlasFaceRetry')).to_be_visible()
        shared_main.locator('#reviewTabs [data-kind="normal"]').click()
        shared_main.locator('#reviewTable .table-row-button').first.click()
        edit=shared_main.locator('#rowEditor')
        name=edit.get_by_label('サーヴァント',exact=True)
        level=edit.get_by_label('通常スキル 1',exact=True)
        name.fill('手入力')
        level.select_option('7')
        candidate=edit.get_by_role('button',name='弓 カタログの名前',exact=True)
        expect(candidate).to_have_count(0)
        faces_unavailable=False
        atlas_faces[face_root+variants[-1]]=base64.b64decode(matching_atlas_face)
        shared_check=shared_workflow.new_page()
        shared_check.goto(origin+'/dist/verification.html')
        shared_check.locator('#auditScreenshots').set_input_files(synthetic)
        shared_editor=audit_repair(shared_check,shared_check.locator('.audit-card').first)
        expect(shared_editor.locator('.audit-candidates').get_by_role('button',name='カタログの名前').first).to_be_visible()
        expect(candidate).to_be_visible()
        expect(name).to_have_value('手入力')
        expect(level).to_have_value('7')
        candidate.click()
        expect(name).to_have_value('カタログの名前')
        expect(level).to_have_value('7')
        shared_workflow.close()
        print('PASS checker cache recovery refreshes candidates in the open main editor and keeps manual edits')

        atlas_directory_blocked=False
        quick_workflow=b.new_context(viewport={'width':375,'height':812},accept_downloads=True)
        quick_workflow.route('**/*',app_route)
        quick_workflow.route(origin+'/dist/workflow-images.js',lambda route:route.fulfill(
            content_type='text/javascript',body="""
            import {inspectScreenshot as inspect} from './workflow-images.js?fixture';
            export * from './workflow-images.js?fixture';
            export async function inspectScreenshot(file,...args) {
                const capture=await inspect(file,...args);
                if (file.name==='approve-stock.png') capture.rows.forEach(row => {
                    Object.assign(row,{code:'701',count:null,countCandidate:0});
                });
                if (file.name==='check-candidates.png' || file.name==='calculate-candidates.png') {
                    capture.rows.length=1;
                    const calculator=file.name==='calculate-candidates.png';
                    Object.assign(capture.rows[0],{code:calculator?'268':'',suggestedCode:undefined,
                        exactReference:calculator,candidateIds:['268','140'],
                        values:[4,null,9],readLevels:[4,null,9],levelCandidates:[null,[6,8],null]});
                }
                return capture;
            }
            """))
        quick=quick_workflow.new_page()
        quick.on('pageerror',lambda e:errors.append(str(e)))
        quick.goto(origin+'/dist/index.html')
        quick.locator('#screenshots').set_input_files({
            'name':'approve-stock.png','mimeType':'image/png','buffer':base64.b64decode(widescreen)
        })
        quick.locator('#openReview').click()
        approve=quick.get_by_role('button',name='「架空の素材」の所持数 0 を確定')
        expect(approve).to_be_visible()
        expect(quick.locator('#reviewTable')).to_contain_text('0（候補）')
        approve.click()
        expect(quick.locator('#rowEditor')).to_be_hidden()
        expect(quick.locator('#reviewTable .flag')).to_have_text('確認済み')
        expect(quick.locator('#reviewTable td').nth(1)).to_have_text('0')
        expect(approve).to_have_count(0)

        quick.locator('a[data-view="import"]').click()
        quick.locator('#screenshots').set_input_files({**synthetic,'name':'calculate-candidates.png'})
        expect(quick.locator('#intakeSummary')).to_have_text('読み取り完了 2枚')
        quick.locator('#openReview').click()
        quick.locator('#quickCalculate').click()
        expect(quick.locator('#calculationStatus')).to_contain_text('計算できた枠は 2 / 3 枠です')
        expect(quick.locator('#calculationStatus')).to_contain_text('確認待ちの通常スキル1枠は集計外です')
        expect(quick.locator('#resultData')).to_contain_text('必要QP 700')
        quick.locator('a[data-view="review"]').click()
        quick.locator('#reviewTabs button[data-kind="normal"]').click()
        quick.locator('#reviewTable .table-row-button').first.click()
        editor=quick.locator('#rowEditor')
        editor.get_by_label('通常スキル 2',exact=True).select_option('6')
        editor.get_by_role('button',name='この内容で確定').click()
        quick.locator('#quickCalculate').click()
        expect(quick.locator('#resultData')).to_contain_text('必要QP 1,100')
        expect(quick.locator('#calculationStatus')).to_have_text('')

        quick.goto(origin+'/dist/verification.html')
        quick.locator('#auditScreenshots').set_input_files({**synthetic,'name':'check-candidates.png'})
        candidate_card=quick.locator('.audit-card')
        for width,height in [(1280,800),(375,812)]:
            quick.set_viewport_size({'width':width,'height':height})
            portrait=candidate_card.locator('.audit-overview-identity img').bounding_box()
            name=candidate_card.locator('.audit-overview h3').bounding_box()
            preview=candidate_card.get_by_alt_text('スクショのスキルレベル').bounding_box()
            read_level=candidate_card.locator('.audit-values').bounding_box()
            assert portrait and name and preview and read_level
            assert portrait['width'] > preview['width'] and preview['height'] > 0
            assert portrait['x']+portrait['width'] <= name['x']
            assert portrait['y'] < name['y']+name['height'] and name['y'] < portrait['y']+portrait['height']
            assert max(portrait['y']+portrait['height'],name['y']+name['height']) <= min(preview['y'],read_level['y'])
            assert preview['x']+preview['width'] <= read_level['x']
            assert preview['y'] < read_level['y']+read_level['height'] and read_level['y'] < preview['y']+preview['height']
            assert quick.evaluate('document.documentElement.scrollWidth===innerWidth')
        candidate_card.get_by_role('button',name='スクショのスキルレベルを拡大').click()
        expect(quick.locator('#auditZoom')).to_be_visible()
        quick.locator('#auditZoomClose').click()
        candidate_editor=audit_repair(quick,candidate_card)
        candidate_editor.get_by_role('button',name='テスト140',exact=True).click()
        candidate_editor.get_by_role('button',name='2枠の候補 Lv.6').click()
        expect(candidate_editor.get_by_label('スキル2',exact=True)).to_have_value('6')
        candidate_editor.get_by_role('button',name='この内容で確定').click()
        expect(candidate_editor).to_be_hidden()
        expect(candidate_card).to_be_hidden()
        expect(candidate_card.locator('.audit-confirm-card')).to_have_count(0)
        expect(quick.get_by_role('tab',name='確認待ち 0件')).to_be_focused()
        quick.get_by_role('tab',name='確認待ち 0件').press('ArrowRight')
        expect(quick.get_by_role('tab',name='確認済み 1件')).to_be_focused()
        expect(candidate_card).to_be_visible()
        confirmed_editor=audit_repair(quick,candidate_card)
        confirmed_editor.get_by_label('スキル2',exact=True).fill('7')
        confirmed_editor.get_by_role('button',name='戻る').click()
        expect(candidate_card.locator('.audit-value').nth(1)).to_have_text('6')
        with quick.expect_download() as quick_truth:
            quick.locator('#auditTruthOut').click()
        accepted=json.loads(quick_truth.value.path().read_bytes())['images'][0]['cards'][0]
        assert accepted['servant']=='140' and accepted['levels']==[4,6,9]
        assert quick.evaluate('document.documentElement.scrollWidth===innerWidth')
        quick_workflow.close()
        print('PASS confirmed zero stock inline and recorded named skill candidates with one confirmation')

        retry_context=b.new_context(viewport={'width':1200,'height':900})
        retry_context.route('**/*',app_route)
        retry_context.route(origin+'/dist/workflow-images.js',lambda route:route.fulfill(
            content_type='text/javascript',body="""
            import {inspectScreenshot as inspect} from './workflow-images.js?fixture';
            export * from './workflow-images.js?fixture';
            export async function inspectScreenshot(...args) {
                (globalThis.recoveryCalls ??= []).push([args[0].name, args[3] ?? null, args[5]?.recoverSkillDigits === true]);
                return inspect(...args);
            }
            """))
        retry_app=retry_context.new_page()
        retry_app.on('pageerror',lambda e:errors.append(str(e)))
        retry_app.goto(origin+'/dist/index.html')
        two_layouts=retry_app.evaluate("""() => {
            const canvas=document.createElement('canvas');
            canvas.width=1536; canvas.height=707;
            const ctx=canvas.getContext('2d');
            ctx.fillStyle='#143782'; ctx.fillRect(0,0,1536,707);
            ctx.fillStyle='#ddd0ae';
            for (const x of [319,755]) ctx.fillRect(x,116,420,126);
            for (const y of [268,407,546]) for (let col=0;col<7;col++) {
                ctx.fillRect(Math.floor(211+130.8*col),y,116,128);
            }
            return canvas.toDataURL().split(',')[1];
        }""")
        retry_app.locator('#screenshots').set_input_files([synthetic,{
            'name':'retry.png','mimeType':'image/png','buffer':base64.b64decode(two_layouts)
        }])
        retry_type=retry_app.get_by_label('retry.pngの画面種別')
        retry_row=retry_app.locator('#captures article').filter(has_text='retry.png')
        expect(retry_type).to_have_value('normal')
        expect(retry_type).to_be_enabled()
        assert abs(retry_type.bounding_box()['y']-retry_row.get_by_role('button',name='削除').bounding_box()['y']) < 14
        retry_type.select_option('items')
        expect(retry_type).to_have_value('items')
        expect(retry_type).to_be_enabled()
        expect(retry_row.locator('.capture-type .status')).to_have_text('')
        expect(retry_app.get_by_label('cards.pngの画面種別')).to_have_value('normal')
        retry_type.select_option('append')
        expect(retry_row.locator('.capture-type .status')).to_have_text('読み直せませんでした。')
        expect(retry_type).to_have_value('items')
        expect(retry_app.locator('#intakeSummary')).to_have_text('読み取り完了 2枚')
        retry_app.set_viewport_size({'width':320,'height':740})
        assert retry_type.bounding_box()['y'] > retry_row.get_by_role('button',name='削除').bounding_box()['y']
        assert retry_app.evaluate('document.documentElement.scrollWidth===innerWidth')
        retry_type.select_option('auto')
        expect(retry_type).to_have_value('normal')
        expect(retry_type).to_be_enabled()
        expect(retry_row.locator('.capture-type .status')).to_have_text('')
        assert retry_app.evaluate("recoveryCalls.filter(([name]) => name === 'retry.png')")==[
            ['retry.png',None,True],['retry.png','items',True],['retry.png','append',True],['retry.png',None,True]
        ]
        retry_context.close()
        print('PASS per-screenshot type changes and retry fallback at desktop and mobile widths')

        assert all(method=='GET' and body is None for method,url,body in api_calls),api_calls
        assert not unexpected_external,unexpected_external
        assert not errors,errors
        print('PASS public desktop/mobile workflow, screenshot isolation, Lv.10 calculation, stock zero, autosave and JSON restore')
        print('Chromium',b.version,'; actual Atlas Academy network NOT tested')
        b.close()
finally: server.shutdown();server.server_close()
