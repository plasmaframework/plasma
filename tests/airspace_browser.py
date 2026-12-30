"""End-to-end checks for the Airspace UI. No public API requests."""
import argparse
from pathlib import Path
import re
import shutil
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from airspace import launch
from server import request


def capture(page, folder, name):
    if folder:
        folder.mkdir(exist_ok=True, parents=True)
        page.evaluate('() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))')
        page.screenshot(path=folder/f'{name}.jpg',quality=88)


def ready(page, origin, suffix=''):
    page.goto(origin + '/' + suffix, wait_until='load')
    expect(page.locator('#earth[data-renderer]')).to_have_count(1, timeout=30000)
    expect(page.locator('#scope')).to_have_text('Global air traffic', timeout=30000)
    expect(page.locator('#callsign')).to_have_text('UAL2441', timeout=15000)
    expect(page.locator('#total')).to_have_text('4,745')
    expect(page.locator('#now')).to_have_text('14:30:00')
    expect(page.locator('#play')).to_have_attribute('aria-label','Play replay')
    page.evaluate('document.fonts.ready')
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')


def seek(page,seconds):
    page.locator('#seek').evaluate(
        """(slider,seconds)=>{
            slider.value=seconds
            slider.dispatchEvent(new Event('input',{bubbles:true}))
            slider.dispatchEvent(new Event('change',{bubbles:true}))
        }""",seconds)


def local_checks(page, origin, folder):
    ready(page,origin)
    expect(page.locator('#origin')).to_have_text('Boston')
    expect(page.locator('#destination')).to_have_text('San Francisco')
    assert page.locator('#destination').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
    expect(page.locator('#alt')).to_have_text('28,000')
    expect(page.locator('#speed')).to_have_text('420')
    expect(page.locator('#length')).to_have_text('4,577 km')
    capture(page,folder,'world')
    page.locator('#paths').click()
    expect(page.locator('#traceLegend')).to_be_visible()
    expect(page.locator('#pathsLayer')).to_be_checked()
    page.locator('#regions').click()
    page.locator('#destinations button').filter(has_text='Europe').click()
    expect(page.locator('#camera')).to_contain_text('47.0°N')
    page.locator('#theatre').click()
    expect(page.locator('#overview')).to_be_hidden()
    capture(page,folder,'trails')
    page.keyboard.press('Escape')
    page.keyboard.press('l')
    expect(page.locator('#traceLegend')).to_be_hidden()
    expect(page.locator('#pathsLayer')).not_to_be_checked()
    page.locator('#home').click()
    expect(page.locator('#camera')).to_have_text('30.0°N 93.0°W')
    page.locator('#follow').click()
    expect(page.locator('#follow')).to_have_attribute('aria-pressed','true')
    expect(page.locator('#camera')).to_contain_text('42.5°N')
    capture(page,folder,'details')
    page.locator('#traffic').press('ArrowLeft')
    expect(page.locator('#follow')).to_have_attribute('aria-pressed','false')
    page.locator('#home').click()
    expect(page.locator('#camera')).to_have_text('30.0°N 93.0°W')
    page.locator('#plus').click()
    expect(page.locator('#minus')).to_be_enabled()
    page.locator('#minus').click()
    expect(page.locator('#minus')).to_be_disabled()
    page.mouse.move(700,467)
    page.mouse.down()
    page.mouse.move(875,435,steps=5)
    page.mouse.up()
    expect(page.locator('#camera')).not_to_have_text('30.0°N 93.0°W')
    page.locator('#regions').click()
    page.locator('#destinations button').filter(has_text='Europe').click()
    expect(page.locator('#camera')).to_contain_text('47.0°N')
    page.locator('#layers').click()
    page.locator('#lighting').select_option('-1')
    page.locator('#hubs').check()
    page.locator('#grid').uncheck()
    page.locator('#links').uncheck()
    page.locator('#floor').select_option('35000')
    page.locator('#layerDialog .primary').click()
    expect(page.locator('#unit')).to_have_text('filtered')
    expect(page.locator('#routeCaption')).to_contain_text('below altitude filter')
    assert 0<int(page.locator('#total').inner_text().replace(',',''))<4745
    expect(page.locator('#detail')).to_be_visible()
    expect(page.locator('#routeCaption')).to_have_text('Selected flight below altitude filter')
    page.locator('#layers').click()
    page.locator('#lighting').select_option('0')
    page.locator('#floor').select_option('0')
    page.locator('#hubs').uncheck()
    page.locator('#grid').check()
    page.locator('#links').check()
    page.keyboard.press('Escape')
    page.locator('#home').click()
    expect(page.locator('#total')).to_have_text('4,745')
    page.locator('#closeDetail').click()
    expect(page.locator('#detail')).to_be_hidden()
    # In the full-globe view three observations fall within a single CSS
    # pixel here. Zoom until every engine can target the exact one.
    for _ in range(3):
        page.locator('#plus').click()
    expect(page.locator('#minus')).to_be_enabled()
    # Use the measured position of UAL2441 near Lake Michigan, projected at 14:30 UTC.
    pt=page.locator('#bounds').evaluate("""node=>{
      const b=node.getBoundingClientRect(),r=Math.min(b.width,b.height)/2*1.55**3
      const p=42.493302*Math.PI/180,l=6.473107*Math.PI/180
      return [b.left+b.width/2+r*Math.cos(p)*Math.sin(l),
        b.top+b.height/2-r*(Math.sin(p)*Math.cos(Math.PI/6)-.5*Math.cos(p)*Math.cos(l))]
    }""")
    page.mouse.move(*map(round,pt))
    expect(page.locator('#traffic')).to_have_class(re.compile(r'\bhit\b'))
    page.mouse.click(*map(round,pt))
    expect(page.locator('#detail')).to_be_visible()
    expect(page.locator('#callsign')).to_have_text('UAL2441')
    page.locator('#home').click()
    page.locator('#theatre').click()
    expect(page.locator('#overview')).to_be_hidden()
    page.keyboard.press('Escape')
    expect(page.locator('#overview')).to_be_visible()
    seek(page,3600)
    expect(page.locator('#now')).to_have_text('01:00:00')
    expect(page.locator('#follow')).to_have_text('Jump to flight')
    page.keyboard.press('/')
    expect(page.locator('#search')).to_be_focused()
    page.locator('#search').fill('invalid12345678')
    expect(page.locator('#noMatches')).to_be_visible()
    page.locator('#search').fill('LHR')
    expect(page.locator('.flightRow').first).to_be_visible()
    page.locator('#search').fill('UAL2441')
    page.locator('#search').press('Enter')
    expect(page.locator('#follow')).to_have_text('Follow flight')
    page.locator('#startLeg').click()
    expect(page.locator('#play')).to_have_attribute('aria-label','Pause replay')
    expect(page.locator('#follow')).to_have_attribute('aria-pressed','true')
    page.locator('#play').click()
    page.locator('#rate').select_option('300')
    expect(page.locator('#rateText')).to_have_text('300×')
    page.locator('#info').click()
    expect(page.locator('#dataset')).to_contain_text('1,237,756')
    page.locator('#aboutDialog [data-close]').click()
    page.locator('#live').click()
    expect(page.locator('#liveMessage')).to_contain_text('disabled')
    expect(page.locator('#paths')).to_be_hidden()
    expect(page.locator('#pathsLayer')).to_be_disabled()
    expect(page.locator('#total')).to_have_text('0')
    page.locator('#saved').click()
    expect(page.locator('#recordings')).to_contain_text('No snapshots')
    page.keyboard.press('Escape')
    page.locator('#replay').click()
    expect(page.locator('#total')).not_to_have_text('0')
    print('Globe, picking, movement, coverage, filters, profile, search, offline and recordings passed',flush=True)


def pair_checks(host, phone, origin, folder):
    ready(host,origin)
    ready(phone,origin,'#pair')
    expect(phone.locator('#shareDialog')).to_be_visible()
    phone.keyboard.press('Escape')
    capture(phone,folder,'mobile')
    phone.locator('#toggleDetail').tap()
    expect(phone.locator('#chart')).to_be_visible()
    phone.locator('#toggleDetail').tap()
    phone.locator('#openSearch').tap()
    phone.locator('#search').fill('JBU133')
    phone.locator('#list button').first.tap()
    expect(phone.locator('#callsign')).to_have_text('JBU133')
    host.locator('#share').click()
    host.locator('#startRoom').click()
    expect(host.locator('#pairedPanel')).to_be_visible()
    expect(host.locator('#pairStatus')).to_contain_text('Connected')
    expect(host.locator('#link')).to_have_value(origin+'/#pair')
    expect(host.locator('#code')).to_be_visible()
    expect(host.locator('#roomMessage')).to_have_text('')
    assert host.locator('#code').evaluate('node=>node.width>280')
    if folder:
        host.locator('#code').screenshot(path=folder/'pair.png')
        (folder/'address.txt').write_text(origin+'/#pair')
    host.keyboard.press('Escape')
    phone.locator('#share').tap()
    phone.locator('#joinRoom').tap()
    expect(phone.locator('#shareDialog')).to_be_hidden()
    expect(phone.locator('#callsign')).to_have_text('UAL2441')
    seek(phone,54000)
    expect(host.locator('#now')).to_have_text('15:00:00')
    host.locator('#rate').select_option('120')
    expect(phone.locator('#rateText')).to_have_text('120×')
    phone.locator('#openSearch').tap()
    phone.locator('#search').fill('JBU133')
    phone.locator('#list button').first.tap()
    expect(host.locator('#callsign')).to_have_text('JBU133')
    host.locator('#follow').click()
    expect(phone.locator('#follow')).to_have_attribute('aria-pressed','true')
    assert request(origin,'/api/room')['state']['follow'] is True
    # A rejected update must undo the optimistic local prediction and leave
    # the peer and SQLite journal unchanged.
    def reject(route):
        if route.request.method=='POST':
            route.fulfill(status=422,json={'error':'Rejected in test'})
        else:
            route.continue_()
    phone.route('**/api/room',reject)
    phone.locator('#play').tap()
    expect(phone.locator('#notice')).to_contain_text('Restored')
    expect(phone.locator('#play')).to_have_attribute('aria-label','Play replay')
    expect(host.locator('#play')).to_have_attribute('aria-label','Play replay')
    phone.unroute('**/api/room',reject)
    phone.locator('#dayRun').tap()
    expect(host.locator('#tourHud')).to_be_visible()
    expect(phone.locator('#tourHud')).to_be_visible()
    host.locator('#play').click()
    expect(phone.locator('#play')).to_have_attribute('aria-label','Play replay')
    seek(phone,28800)
    expect(host.locator('#now')).to_have_text('08:00:00')
    expect(host.locator('#tourRegion')).to_have_text('South-East Asia')
    expect(phone.locator('#tourRegion')).to_have_text('South-East Asia')
    expect(host.locator('#exposureKey')).to_be_visible()
    capture(host,folder,'tour')
    phone.locator('#dayRun').tap()
    expect(host.locator('#tourHud')).to_be_hidden()
    expect(host.locator('#callsign')).to_have_text('UAL2441')
    phone.locator('#share').tap()
    phone.locator('#leave').tap()
    expect(phone.locator('#pairStatus')).to_be_hidden()
    seek(host,36000)
    expect(host.locator('#pairStatus')).to_contain_text('Connected')
    expect(host.locator('#now')).to_have_text('10:00:00')
    expect(phone.locator('#now')).to_have_text('14:30:00')
    host.locator('#share').click()
    host.locator('#leave').click()
    print('Two real screens, pairing, optimistic rollback, follow, tour, seeking and leaving passed',flush=True)


def replay_links(host,phone,origin,folder):
    link=origin+'/#flight/2026-12-25/UAL2112.127/52200000'
    # This callsign flew on to Palm Springs after reaching Denver.
    host.goto('about:blank')
    host.goto(link)
    expect(host.locator('#scope')).to_have_text('Global air traffic',timeout=30000)
    expect(host.locator('#callsign')).to_have_text('UAL2112')
    expect(host.locator('#from')).to_have_text('IAH')
    expect(host.locator('#to')).to_have_text('DEN')
    expect(host.locator('#now')).to_have_text('14:30:00')
    expect(host.locator('#play')).to_have_attribute('aria-label','Play replay')
    host.get_by_role('button',name='Share flight',exact=True).click()
    expect(host.locator('#flightLink')).to_have_value(link)
    expect(host.locator('#linkSummary')).to_contain_text('14:30:00 UTC')
    capture(host,folder,'share-flight')
    host.keyboard.press('Escape')
    phone.goto('about:blank')
    phone.goto(link)
    expect(phone.locator('#callsign')).to_have_text('UAL2112',timeout=30000)
    phone.locator('#toggleDetail').tap()
    phone.locator('#linkFlight').tap()
    expect(phone.locator('#flightLink')).to_have_value(link)
    # Exercise the plain-HTTP fallback without replacing the user's clipboard.
    phone.evaluate("""() => {
      Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true})
      document.execCommand=op=>{
        const el=document.activeElement
        if (op!=='copy') return false
        window.copiedLink=el.value.slice(el.selectionStart,el.selectionEnd)
        return true
      }
    }""")
    phone.locator('#copyFlight').tap()
    expect(phone.locator('#linkMessage')).to_have_text('Link copied')
    assert phone.evaluate('window.copiedLink')==link
    capture(phone,folder,'share-phone')
    phone.keyboard.press('Escape')
    phone.locator('#toggleDetail').tap()
    phone.locator('#share').tap()
    with phone.expect_response(lambda r:r.url==origin+'/api/room' and r.request.method=='POST') as write:
        phone.locator('#startRoom').tap()
    assert write.value.status==200
    expect(phone.locator('#pairedPanel')).to_be_visible()
    expect(phone.locator('#pairStatus')).to_contain_text('Connected')
    phone.keyboard.press('Escape')
    host.locator('#share').click()
    host.locator('#joinRoom').click()
    expect(host.locator('#shareDialog')).to_be_hidden()
    expect(host.locator('#pairStatus')).to_contain_text('Connected')
    seek(phone,70400)
    expect(host.locator('#now')).to_have_text('19:33:20')
    expect(host.locator('#from')).to_have_text('IAH')
    expect(host.locator('#to')).to_have_text('DEN')
    expect(host.locator('#routeCaption')).to_contain_text('Track ended')
    for page in (phone,host):
        page.locator('#share').click()
        page.locator('#leave').click()
    host.goto(origin+'/#flight/2026-12-25/UAL2112.11532/70400000')
    expect(host.locator('#from')).to_have_text('DEN')
    expect(host.locator('#to')).to_have_text('PSP')
    for suffix in ('2026-12-25/UAL2112.127/70400000','2026-12-24/UAL2112.127/52200000',
                   '2026-12-25/UAL2112.128/52200000','2026-12-25/UAL2112.127/NaN'):
        host.goto(origin+'/#flight/'+suffix)
        expect(host.locator('#notice')).to_contain_text('unavailable')
        expect(host.locator('#to')).to_have_text('PSP')
        expect(host.locator('#pairStatus')).to_be_hidden()
    print('Independent phone and desktop replay links, repeated callsigns and invalid links passed',flush=True)


def textures(browser,origin,folder):
    # Separate contexts keep valid preloaded images from masking the failure.
    page=browser.new_page(viewport={'width':1440,'height':900},reduced_motion='reduce')
    broken='**/public/night.jpg*'
    def corrupt(route):
        route.fulfill(status=200,content_type='image/jpeg',body=b'not an image')
    page.route(broken,corrupt)
    ready(page,origin)
    expect(page.locator('#notice')).to_contain_text('Night imagery unavailable')
    expect(page.locator('#earth')).to_have_attribute('data-renderer',re.compile('webgl|canvas'))
    capture(page,folder,'no-night')
    page.close()
    page=browser.new_page(viewport={'width':1440,'height':900},reduced_motion='reduce')
    day='**/public/day.jpg*'
    page.route(broken,corrupt)
    page.route(day,lambda route:route.fulfill(status=503,body=b''))
    ready(page,origin,'?canvas')
    expect(page.locator('#notice')).to_contain_text('Earth imagery unavailable')
    expect(page.locator('#earth')).to_have_attribute('data-renderer','canvas')
    page.locator('#follow').click()
    expect(page.locator('#follow')).to_have_attribute('aria-pressed','true')
    capture(page,folder,'no-textures')
    page.unroute(day)
    page.unroute(broken)
    with page.expect_navigation():
        page.locator('#retry').click()
    expect(page.locator('#earth[data-renderer]')).to_have_count(1,timeout=30000)
    expect(page.locator('#scope')).to_have_text('Global air traffic',timeout=30000)
    expect(page.locator('#status')).to_be_hidden()
    page.close()
    print('Independent texture failures, simplified sphere, tracking and recovery passed',flush=True)


def degraded(page, origin):
    # UAL2441 starts in the 12:00 UTC part and keeps its original link ID.
    bad='**/data/tracks-6.gz*'
    page.route(bad,lambda route:route.fulfill(status=200,body=b'not gzip'))
    page.goto(origin+'/?canvas#flight/2026-12-25/UAL2441.401789/52200000')
    expect(page.locator('#earth')).to_have_attribute('data-renderer','canvas',timeout=30000)
    expect(page.locator('#scope')).to_have_text('Partial coverage',timeout=30000)
    assert 0<int(page.locator('#total').inner_text().replace(',',''))<4745
    expect(page.locator('#detail')).to_be_hidden()
    page.unroute(bad)
    page.locator('#retry').click()
    expect(page.locator('#scope')).to_have_text('Global air traffic',timeout=30000)
    expect(page.locator('#total')).to_have_text('4,745')
    expect(page.locator('#callsign')).to_have_text('UAL2441')
    expect(page.locator('#now')).to_have_text('14:30:00')
    expect(page.locator('#camera')).not_to_have_text('30.0°N 93.0°W')
    page.locator('#paths').click()
    expect(page.locator('#traceLegend')).to_be_visible()
    # A missing parallel source keeps the replay. A retry needs only
    # the small world index. All twelve track files have been validated.
    index='**/api/world'
    def partial(route):
        response=route.fetch()
        data=response.json()
        data['airports']=None
        route.fulfill(json=data)
    page.route(index,partial)
    page.goto(origin)
    expect(page.locator('#scope')).to_have_text('Partial coverage',timeout=30000)
    expect(page.locator('#total')).to_have_text('4,745')
    expect(page.locator('#notice')).to_contain_text('Airport index unavailable')
    expect(page.locator('#callsign')).to_have_text('UAL2441')
    page.unroute(index,partial)
    loaded=[]
    page.on('request',lambda r: loaded.append(r.url) if '/data/tracks-' in r.url else None)
    page.locator('#retry').click()
    expect(page.locator('#scope')).to_have_text('Global air traffic')
    expect(page.locator('#origin')).to_have_text('Boston')
    assert not loaded,loaded
    page.goto(origin+'/tutorial')
    expect(page.locator('#open')).to_have_attribute('href','/')
    expect(page.locator('article h2')).to_have_count(8)
    page.locator('#open').click()
    expect(page.locator('#total')).to_have_text('4,745',timeout=30000)
    print('Software renderer, corrupt replay recovery and embedded tutorial round trip passed',flush=True)


def hold_replay(page, origin, suffix=''):
    page.add_init_script("""{
        const original=window.fetch
        const gate=new Promise(resolve=>window.releaseReplay=resolve)
        window.reads=0
        window.aborted=0
        window.fetch=async function(input,opts) {
            if (String(input).includes('/data/tracks-')) {
                document.documentElement.dataset.reads=String(++window.reads)
                opts.signal.addEventListener('abort',()=>{
                    document.documentElement.dataset.aborted=String(++window.aborted)
                },{once:true})
                await gate
                opts.signal.throwIfAborted()
            }
            return original.call(this,input,opts)
        }
    }""")
    page.goto(origin+'/?canvas'+suffix,wait_until='domcontentloaded')
    expect(page.locator('html')).to_have_attribute('data-reads','3',timeout=20000)


def interrupted_navigation(browser, origin):
    # WebKit can cancel network reads between beforeunload and pagehide.
    # Hold the first three requests so the gap is reproducible on every engine.
    with browser.new_page(reduced_motion='reduce') as page:
        errors=[]
        page.on('pageerror',lambda error:errors.append(error.stack))
        hold_replay(page,origin)
        root=page.locator('html')
        # A navigation that leaves this document in place must allow playback to recover.
        page.evaluate("dispatchEvent(new Event('beforeunload',{cancelable:true}))")
        expect(root).to_have_attribute('data-aborted','3')
        expect(root).to_have_attribute('data-reads','6')
        # Mobile browsers can hide the page without first firing beforeunload.
        for early,reads in [(True,6),(False,9)]:
            page.evaluate("""async early=>{
                if (early) dispatchEvent(new Event('beforeunload',{cancelable:true}))
                dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))
                await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
            }""",early)
            expect(root).to_have_attribute('data-aborted',str(reads))
            assert page.evaluate('window.reads')==reads
            page.evaluate("dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))")
            expect(root).to_have_attribute('data-reads',str(reads+3))
        release_replay(page)
        expect(page.locator('#scope')).to_have_text('Global air traffic')
        expect(page.locator('#total')).to_have_text('4,745')
        assert page.evaluate('window.reads')==9+12  # Nine aborted reads and all twelve replay parts.
        assert not errors,errors
    print('Cancelled departure and restored page each resumed one replay download queue',flush=True)


def waiting_guest(browser, origin):
    """Detach during a gap without jumping back to the host's start time."""
    with browser.new_page(viewport={'width':1440,'height':900},reduced_motion='reduce') as host, \
            browser.new_page(viewport={'width':390,'height':844},has_touch=True,reduced_motion='reduce') as guest:
        ready(host,origin,'?canvas')
        host.locator('#share').click()
        host.locator('#startRoom').click()
        expect(host.locator('#pairStatus')).to_contain_text('Connected')
        host.keyboard.press('Escape')
        hold_replay(guest,origin,'#pair')
        guest.locator('#joinRoom').tap()
        expect(guest.locator('#pairStatus')).to_contain_text('Connected')
        host.locator('#dayRun').click()
        expect(guest.locator('#tourHud')).to_be_visible()
        expect(guest.locator('#tourCount')).to_have_text('—')
        stamp=guest.locator('#now').inner_text()
        expect(guest.locator('#now')).not_to_have_text(stamp)
        guest.locator('#share').tap()
        before=int(guest.locator('#seek').input_value())
        guest.locator('#leave').tap()
        expect(guest.locator('#pairStatus')).to_be_hidden()
        expect(guest.locator('#busy')).to_contain_text('Waiting')
        guest.wait_for_timeout(750)
        held=int(guest.locator('#seek').input_value())
        assert held>=before>0, (before,held)
        guest.wait_for_timeout(750)
        assert held==int(guest.locator('#seek').input_value())
        assert request(origin,'/api/room')['state']['mode']=='tour'
        guest.evaluate('window.releaseReplay()')
        expect(guest.locator('#tourCount')).to_have_text(re.compile('[1-9][0-9,]*'),timeout=20000)
        expect(guest.locator('#seek')).not_to_have_value(str(held))
        assert int(guest.locator('#seek').input_value())>held
        print('A guest tracked the host before the first part and left without rewinding',flush=True)


def release_replay(page):
    # Observe the real decoder. Waiting on the network alone can switch
    # modes before the last inflated part has reached the archive.
    page.evaluate("""async()=>{
        const {Replay}=await import('/public/replay.js')
        const add=Replay.prototype.add
        Replay.prototype.add=function(...args) {
            add.apply(this,args)
            document.documentElement.dataset.loadedParts=String(this.loaded.size)
        }
        window.releaseReplay()
    }""")
    expect(page.locator('html')).to_have_attribute('data-loaded-parts','12',timeout=30000)
    page.evaluate('()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')


def pending_flights(page, origin):
    """Resolve a same-document flight link while the requested leg is still on disk."""
    leg='2026-12-25/UAL2112.11532/70400000'
    def visit(token):
        page.evaluate("""hash=>new Promise(resolve=>{
            if (hash===location.hash) throw Error('Expected a new flight link')
            addEventListener('hashchange',()=>resolve(),{once:true})
            location.hash=hash
        })""",'#flight/'+token)

    hold_replay(page,origin)
    page.locator('#live').click()
    expect(page.locator('#liveMessage')).to_contain_text('disabled')
    page.locator('#share').click()
    page.locator('#startRoom').click()
    expect(page.locator('#pairStatus')).to_contain_text('Connected')
    page.keyboard.press('Escape')
    visit(leg)
    expect(page.locator('#notice')).to_contain_text('Leave the shared view')
    expect(page.locator('#live')).to_have_attribute('aria-pressed','true')
    assert request(origin,'/api/room')['state']['mode']=='live'
    page.locator('#share').click()
    page.locator('#leave').click()
    for invalid in ('2026-12-24/UAL2112.11532/70400000','2026-12-25/UAL2112.11532/NaN',
                    '2026-12-25/UAL2112.11532/86400000'):
        visit(invalid)
        expect(page.locator('#notice')).to_contain_text('unavailable')
        expect(page.locator('#live')).to_have_attribute('aria-pressed','true')
    visit(leg)
    expect(page.locator('#replay')).to_have_attribute('aria-pressed','true')
    assert page.evaluate('window.reads')==3
    release_replay(page)
    expect(page.locator('#scope')).to_have_text('Global air traffic')
    expect(page.locator('#callsign')).to_have_text('UAL2112')
    expect(page.locator('#from')).to_have_text('DEN')
    expect(page.locator('#to')).to_have_text('PSP')
    expect(page.locator('#now')).to_have_text('19:33:20')
    expect(page.locator('#play')).to_have_attribute('aria-label','Play replay')
    assert page.evaluate('window.reads')==12

    # The same gate is reinstalled for a fresh document. Open an offline
    # fixture, then change the user's mind before the delayed leg arrives.
    frame={'asOf':1798200000000,'aircraft':[]}
    page.route(origin+'/api/recordings',lambda route:route.fulfill(
        json={'recordings':[{'id':'1','asOf':frame['asOf'],'count':0}]}))
    page.route(origin+'/api/recordings/1',lambda route:route.fulfill(json=frame))
    page.goto(origin+'/?canvas&recording',wait_until='domcontentloaded')
    expect(page.locator('html')).to_have_attribute('data-reads','3',timeout=20000)
    page.locator('#live').click()
    expect(page.locator('#liveMessage')).to_contain_text('disabled')
    page.locator('#saved').click()
    page.locator('#recordings button').click()
    expect(page.locator('#liveMessage')).to_contain_text('Saved snapshot')
    visit(leg)
    expect(page.locator('#replay')).to_have_attribute('aria-pressed','true')
    page.locator('#live').click()
    release_replay(page)
    expect(page.locator('#live')).to_have_attribute('aria-pressed','true')
    page.locator('#replay').click()
    expect(page.locator('#scope')).to_have_text('Global air traffic')
    expect(page.locator('#now')).to_have_text('14:30:00')
    expect(page.locator('#detail')).to_be_hidden()
    assert page.evaluate('window.reads')==12
    print('Delayed flight links, paired controls, malformed links and cancellation passed',flush=True)


def background_replay(page, origin):
    """Finish the archive in live mode, then return to a playable clock."""
    hold_replay(page,origin)
    page.locator('#live').click()
    expect(page.locator('#live')).to_have_attribute('aria-pressed','true')
    release_replay(page)
    page.locator('#replay').click()
    expect(page.locator('#scope')).to_have_text('Global air traffic')
    expect(page.locator('#total')).to_have_text('4,745')
    expect(page.locator('#now')).to_have_text('14:30:00')
    page.locator('#play').click()
    expect(page.locator('#now')).not_to_have_text('14:30:00')
    assert page.evaluate('window.reads') == 12
    print('Background replay completed while viewing live data and played without a second download',flush=True)


def check(browser, origin, folder=None):
    desktop=browser.new_page(viewport={'width':1440,'height':900},reduced_motion='reduce')
    mobile=browser.new_page(viewport={'width':390,'height':844},has_touch=True,reduced_motion='reduce')
    errors=[]
    unexpected=[]
    actions=[]
    def record(response):
        if response.url==origin+'/api/room' and response.request.method=='POST':
            actions.append((response.status, response.request.post_data, response.request.headers.get('sec-fetch-site')))
    for page in (desktop,mobile):
        page.set_default_timeout(9000)
        page.on('response',record)
        page.on('pageerror',lambda error: errors.append(error.stack))
        page.on('request',lambda req: unexpected.append(req.url) if urlsplit(req.url).scheme in ('http','https') and
                not req.url.startswith(origin+'/') else None)
    try:
        local_checks(desktop,origin,folder)
        pair_checks(desktop,mobile,origin,folder)
        replay_links(desktop,mobile,origin,folder)
        textures(browser,origin,folder)
        degraded(desktop,origin)
        pending_flights(desktop,origin)
        background_replay(mobile,origin)
        interrupted_navigation(browser,origin)
        waiting_guest(browser,origin)
        assert not errors, errors
        assert not unexpected, unexpected
    except BaseException:
        print('Room submissions',actions,flush=True)
        print('Browser errors',errors,'external requests',unexpected,flush=True)
        capture(desktop,folder,'failure')
        capture(mobile,folder,'failure-phone')
        raise
    finally:
        desktop.close()
        mobile.close()


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('app',type=Path)
    parser.add_argument('--binary',type=Path,help='Development server binary. Default runs the standalone build alone.')
    parser.add_argument('--engine',choices=['chromium','firefox','webkit'],action='append')
    parser.add_argument('--captures',type=Path)
    args=parser.parse_args()
    expect.set_options(timeout=12000)
    with TemporaryDirectory(prefix='airspace-browser-') as temp, sync_playwright() as playwright:
        if args.binary:
            app=args.app.resolve()
            binary=args.binary.resolve()
        else:
            app=Path(temp)
            binary=Path(shutil.copy2(args.app/'bin/airspace',app/'airspace'))
        for engine in args.engine or ['chromium','firefox','webkit']:
            print('Testing',engine,flush=True)
            with launch(app,binary) as base, getattr(playwright,engine).launch() as agent:
                check(agent,base,args.captures/engine if args.captures else None)
