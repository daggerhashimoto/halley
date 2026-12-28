from base64 import b64encode
from pathlib import Path
import subprocess

def bundle(entry, *extra):
    return subprocess.check_output([
        'node_modules/.bin/esbuild', entry, '--minify', '--legal-comments=inline', *extra
    ]).decode()

css = '\n'.join(bundle(str(path)) for path in sorted(Path('styles').glob('*.css')))
for f in Path('art').iterdir():
    if f.suffix not in ('.webp','.woff2'):
        continue
    name = 'art/' + f.name
    if name not in css:
        raise RuntimeError('Unused asset '+name)
    mime = 'image/webp' if f.suffix == '.webp' else 'font/woff2'
    css = css.replace(name, f'data:{mime};base64,' + b64encode(f.read_bytes()).decode())
js = bundle('app.jsx', '--bundle', '--jsx=automatic').replace('</script',r'<\/script')
template = Path('shell.html').read_text()
head, tail = template.split('SCRIPT')
page = head.replace('STYLE',css) + js + tail
notices = ['Velorum. Includes adaptations of Aceternity UI components. See README for source links.']
for license in sorted(Path('art').glob('*-LICENSE.txt')):
    notices.append(license.read_text())
for package in ['react','react-dom','scheduler','motion','motion-dom','motion-utils','framer-motion','tslib']:
    for path in (Path('node_modules') / package).glob('LICENSE*'):
        notices.append(package+'\n'+path.read_text())
Path('Velorum.html').write_text(page+'\n<!--\n'+'\n'.join(notices)+'\n-->\n')
