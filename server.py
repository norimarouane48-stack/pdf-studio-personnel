#!/usr/bin/env python3
"""PDF Studio local/self-hosted server. Requires PyMuPDF and LibreOffice."""
import base64, hmac, io, json, os, re, shutil, subprocess, tempfile, threading, zipfile, webbrowser
from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, quote
import fitz

BASE=Path(__file__).parent / 'site'
MAX_UPLOAD=35*1024*1024  # Compatible with memory-constrained free hosting
PROCESS_LOCK=threading.BoundedSemaphore(value=1)  # Prevent simultaneous LibreOffice/PDF jobs exhausting free-tier RAM
CONV_NAMES=['0.0.1_Convocations_Titulaires.pdf','0.0.2_Convocations_suppléants.pdf','0.0.3_convocation_M_GAUTIER.pdf','0.0.4_convocations_M_BLANC.pdf']

def safe(s):
    s=re.sub(r'[\\/:*?"<>|\x00-\x1f]', '_',str(s)).strip(' .')[:130]
    return s or 'document'

def parts_from(body, content_type):
    msg=BytesParser(policy=default).parsebytes(b'MIME-Version: 1.0\r\nContent-Type: '+content_type.encode()+b'\r\n\r\n'+body)
    opts={}; files=[]
    if not msg.is_multipart(): raise ValueError('Formulaire invalide')
    for p in msg.iter_parts():
        name=p.get_param('name',header='content-disposition')
        filename=p.get_filename()
        raw=p.get_payload(decode=True) or b''
        if filename is not None: files.append((safe(filename),raw))
        elif name=='options': opts=json.loads(raw.decode('utf-8'))
    return files,opts

def require_pdf(filename,data):
    if not filename.lower().endswith('.pdf'): raise ValueError('Seuls les fichiers PDF sont acceptés par cet outil')
    try: doc=fitz.open(stream=data,filetype='pdf')
    except Exception: raise ValueError('PDF illisible, chiffré ou endommagé')
    if doc.needs_pass: doc.close();raise ValueError('Les PDF protégés par un mot de passe ne sont pas pris en charge')
    return doc

def to_pdf(doc):
    # garbage=4 and deflate optimise output; valid documents only
    return doc.tobytes(garbage=3,deflate=True)

def indices(spec,n):
    if isinstance(spec,list):
        vals=[int(x) for x in spec]
        if any(x<1 or x>n for x in vals): raise ValueError('Page hors limites')
        return [v-1 for v in vals]
    s=str(spec or '').strip().lower()
    if s=='all': return list(range(n))
    out=[]
    for seg in s.split(','):
        m=re.fullmatch(r'\s*(\d+)\s*(?:-\s*(\d+)\s*)?',seg)
        if not m: raise ValueError('Plage invalide : '+seg)
        a,b=int(m[1]),int(m[2] or m[1]);
        if a<1 or b>n or a>b: raise ValueError('Plage de pages hors limites')
        out.extend(range(a-1,b))
    return out

def zipfiles(items, compression=zipfile.ZIP_DEFLATED):
    out=io.BytesIO()
    with zipfile.ZipFile(out,'w',compression) as z:
        used=set()
        for name,data in items:
            stem=safe(name.removesuffix('.pdf'))
            name=stem+'.pdf'
            suffix=2
            while name.casefold() in used:
                name=f'{stem}_{suffix}.pdf'
                suffix+=1
            used.add(name.casefold())
            z.writestr(name,data)
    return out.getvalue()

def office_binary():
    """Find LibreOffice on Linux, macOS and common Windows installs."""
    found=shutil.which('libreoffice') or shutil.which('soffice')
    if found:return found
    guesses=[]
    for key in ('PROGRAMFILES','PROGRAMFILES(X86)'):
        folder=os.environ.get(key)
        if folder:guesses.append(Path(folder)/'LibreOffice'/'program'/'soffice.exe')
    guesses.extend((Path('/Applications/LibreOffice.app/Contents/MacOS/soffice'),))
    return str(next((x for x in guesses if x.is_file()),''))

def convert_word(files):
    """Convert a batch with a single LibreOffice process to reduce cold-start cost.

    This is especially important on the 512 MB Render Free tier. Each input
    receives a distinct prefixed temporary name; exported PDF names retain
    the originals. No input or output is persisted after the request.
    """
    if not files:raise ValueError('Ajoutez au moins un document Word')
    if len(files)>50:raise ValueError('Maximum : 50 documents par conversion')
    office=office_binary()
    if not office: raise RuntimeError('LibreOffice n’est pas installé sur le serveur : conversion Word indisponible')
    with tempfile.TemporaryDirectory(prefix='pdfstudio_') as root:
        root=Path(root);source=root/'source';output=root/'output';source.mkdir();output.mkdir()
        profile=(root/'lo_profile').as_uri()
        inputs=[];mapping=[];used=set()
        for i,(name,raw) in enumerate(files):
            if Path(name).suffix.lower() not in ('.doc','.docx'):raise ValueError('Formats acceptés : .doc et .docx')
            if not raw: raise ValueError('Fichier Word vide : '+name)
            stem=safe(Path(name).stem)
            f=source/f'{i:03d}_{stem}{Path(name).suffix.lower()}'
            f.write_bytes(raw)
            inputs.append(str(f))
            pdfname=stem+'.pdf'
            if pdfname.casefold() in used:
                j=2
                while f'{stem}_{j}.pdf'.casefold() in used:j+=1
                pdfname=f'{stem}_{j}.pdf'
            used.add(pdfname.casefold())
            mapping.append((name,f.stem+'.pdf',pdfname))
        cmd=[office,f'-env:UserInstallation={profile}','--headless','--convert-to','pdf:writer_pdf_Export','--outdir',str(output),*inputs]
        try:subprocess.run(cmd,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=240)
        except subprocess.TimeoutExpired:raise RuntimeError('La conversion Word a dépassé le délai maximal')
        result=[]
        for original,temporary,finalname in mapping:
            dest=output/temporary
            if not dest.exists() or dest.stat().st_size==0:
                raise RuntimeError(f'Impossible de convertir « {original} ». Vérifiez que le document est lisible et sans mot de passe.')
            result.append((finalname,dest.read_bytes()))
        return result

def process(files,opt):
    tool=opt.get('tool')
    if not files:raise ValueError('Aucun fichier fourni')
    name=safe(str(opt.get('name') or 'document').removesuffix('.pdf'))+'.pdf'
    if tool=='word':
        results=convert_word(files)
        if len(results)==1:return results[0][1],results[0][0],'application/pdf'
        return zipfiles(results,zipfile.ZIP_STORED),'PDF_Studio_Word_vers_PDF.zip','application/zip'
    if tool=='images':
        out=fitz.open()
        for fn,raw in files:
            if Path(fn).suffix.lower() not in ('.jpg','.jpeg','.png'):raise ValueError('Ajoutez uniquement des images JPEG ou PNG')
            try:
                img=fitz.open(stream=raw,filetype='png' if fn.lower().endswith('.png') else 'jpeg')
                pdf=fitz.open('pdf',img.convert_to_pdf());out.insert_pdf(pdf);pdf.close();img.close()
            except Exception:raise ValueError('Image impossible à convertir : '+fn)
        b=to_pdf(out);out.close();return b,name,'application/pdf'
    docs=[]
    try:
        docs=[require_pdf(fn,raw) for fn,raw in files]
        if tool=='merge':
            out=fitz.open()
            for d in docs:out.insert_pdf(d)
        else:
            if len(docs)!=1:raise ValueError('Cet outil accepte un seul document PDF')
            d=docs[0]; n=d.page_count
            if tool=='convocations':
                if n!=4:raise ValueError('Le PDF de convocations doit contenir exactement 4 pages')
                result=[]
                for i,fn in enumerate(CONV_NAMES):
                    single=fitz.open();single.insert_pdf(d,from_page=i,to_page=i);result.append((fn,to_pdf(single)));single.close()
                return zipfiles(result),'Convocations_signees.zip','application/zip'
            if tool in ('split','delete','organize'):
                out=fitz.open()
                if tool=='split': order=indices(opt.get('pages','1'),n)
                elif tool=='delete':
                    selected=set(indices(opt.get('selected',[]),n));order=[i for i in range(n) if i not in selected]
                    if not selected:raise ValueError('Sélectionnez les pages à supprimer')
                else:
                    order=indices(opt.get('order') or 'all',n)
                    if len(order)!=n or len(set(order))!=n:
                        raise ValueError('Le nouvel ordre doit contenir chaque page une seule fois')
                if not order:raise ValueError('Il faut conserver au moins une page')
                for i in order:out.insert_pdf(d,from_page=i,to_page=i,links=False,annots=True)
            else:
                out=fitz.open();out.insert_pdf(d)
                if tool=='rotate':
                    for i in indices(opt.get('selected') or opt.get('pages','all'),n):
                        p=out[i];p.set_rotation((p.rotation+int(opt.get('angle',90)))%360)
                elif tool=='number':
                    start=int(opt.get('start',1))
                    position=opt.get('position','bottom-center')
                    positions={
                        'top-left':(True,0),'top-center':(True,1),'top-right':(True,2),
                        'bottom-left':(False,0),'bottom-center':(False,1),'bottom-right':(False,2),
                    }
                    if position not in positions:raise ValueError('Position de numérotation invalide')
                    top,align=positions[position]
                    for i,p in enumerate(out):
                        text=str(start+i)
                        bounds=p.rect
                        margin=min(18,bounds.width/10,bounds.height/10)
                        width=fitz.get_text_length(text,fontname='helv',fontsize=10)
                        size=min(10,(bounds.width-2*margin)/width*10,bounds.height/3)
                        width=width*size/10
                        x=(margin,(bounds.width-width)/2,bounds.width-margin-width)[align]
                        y=margin+size if top else bounds.height-margin
                        point=fitz.Point(x,y)*p.derotation_matrix
                        p.insert_text(point,text,fontsize=size,rotate=p.rotation,color=(.35,.39,.46),overlay=True)
                elif tool in ('watermark','text'):
                    mark=str(opt.get('mark') or '').strip()
                    if not mark:raise ValueError('Indiquez le texte à insérer')
                    if tool=='watermark':
                        opacity=float(opt.get('opacity',.2))
                        if not .05<=opacity<=1:raise ValueError('Opacité comprise entre 0,05 et 1')
                        for p in out:
                            bounds=p.rect
                            width=fitz.get_text_length(mark,fontname='helv',fontsize=1)
                            size=min(40,bounds.width*.72/width,bounds.height*.3)
                            point=fitz.Point((bounds.width-width*size)/2,bounds.height*.52)
                            p.insert_text(point*p.derotation_matrix,mark,fontsize=size,rotate=p.rotation,color=(.48,.46,.64),fill_opacity=opacity,overlay=True)
                    else:
                        size=float(opt.get('fontSize',14));x=float(opt.get('x',40));y=float(opt.get('y',40))
                        if not 1<=size<=200:raise ValueError('Taille de texte invalide')
                        for p in out:
                            point=fitz.Point(x,y)*p.derotation_matrix
                            p.insert_text(point,mark,fontsize=size,rotate=p.rotation,color=(.12,.17,.25),overlay=True)
                else: raise ValueError('Outil inconnu : '+str(tool))
        result=to_pdf(out);out.close();return result,name,'application/pdf'
    finally:
        for d in docs:d.close()

class Handler(BaseHTTPRequestHandler):
    def authorized(self):
        """Optional Basic authentication for a public personal deployment.

        Only enable behind HTTPS (Render supplies it automatically).  The health
        endpoint stays public so Render can perform its health check.
        """
        password = os.environ.get('PDF_STUDIO_PASSWORD', '')
        if not password:
            return True
        try:
            scheme, token = self.headers.get('Authorization', '').split(' ', 1)
            if scheme.lower() == 'basic':
                decoded = base64.b64decode(token.strip(), validate=True).decode('utf-8')
                username, candidate = decoded.split(':', 1)
                if hmac.compare_digest(username, 'pdfstudio') and hmac.compare_digest(candidate, password):
                    return True
        except (ValueError, UnicodeDecodeError, KeyError):
            pass
        self.send_response(401)
        self.send_header('WWW-Authenticate', 'Basic realm="PDF Studio", charset="UTF-8"')
        self.send_header('Content-Length', '0')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        return False

    def log_message(self,format,*args):print('%s - %s'%(self.address_string(),format%args))
    def send(self,data,content_type='application/octet-stream',name=None,status=200):
        self.send_response(status);self.send_header('Content-Type',content_type);self.send_header('Content-Length',str(len(data)))
        self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Referrer-Policy','no-referrer'); self.send_header('X-Frame-Options','DENY')
        if name:
            sanitized=safe(name)
            ascii_name=(sanitized.encode('ascii','ignore').decode('ascii') or 'document.pdf').replace('\"','')
            self.send_header('Content-Disposition',f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(sanitized)}")
        self.end_headers();self.wfile.write(data)
    def do_GET(self):
        path=urlparse(self.path).path
        if path=='/api/health':return self.send(json.dumps({'ready':True,'word':bool(office_binary())}).encode(),'application/json')
        if not self.authorized():return
        if path=='/':path='/index.html'
        target=(BASE/path.lstrip('/')).resolve()
        if not target.is_relative_to(BASE.resolve()) or not target.is_file():return self.send(b'Not found','text/plain',status=404)
        ct={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png'}.get(target.suffix,'application/octet-stream')
        self.send(target.read_bytes(),ct)
    def do_POST(self):
        if not self.authorized():return
        if urlparse(self.path).path not in ('/api/process','/api/preview','/api/page'):return self.send(b'Not found',status=404)
        if not PROCESS_LOCK.acquire(timeout=20):
            return self.send(json.dumps({'error':'Le serveur gratuit traite déjà un document. Réessayez dans quelques instants.'}).encode(),'application/json',status=503)
        try:
            return self._post_locked()
        finally:
            PROCESS_LOCK.release()

    def _post_locked(self):
        try:
            length=int(self.headers.get('Content-Length','0'))
            if not 0<length<=MAX_UPLOAD:raise ValueError('Taille maximale totale pour cet hébergement : 35 Mo')
            content_type=self.headers.get('Content-Type','')
            if not content_type.startswith('multipart/form-data'):raise ValueError('Formulaire attendu')
            files,opt=parts_from(self.rfile.read(length),content_type)
            if urlparse(self.path).path=='/api/page':
                if len(files)!=1:raise ValueError('Un seul PDF pour la prévisualisation')
                d=require_pdf(*files[0])
                try:
                    ix=int(opt.get('page',1))-1
                    if ix<0 or ix>=d.page_count:raise ValueError('Numéro de page hors limites')
                    p=d[ix]; scale=min(1280/p.rect.width,1500/p.rect.height,2.1)
                    pix=p.get_pixmap(matrix=fitz.Matrix(scale,scale),alpha=False)
                    data={'image':base64.b64encode(pix.tobytes('jpeg',jpg_quality=87)).decode('ascii'),'page':ix+1}
                finally:d.close()
                return self.send(json.dumps(data).encode(),'application/json')
            if urlparse(self.path).path=='/api/preview':
                if len(files)!=1:raise ValueError('Un seul PDF pour la prévisualisation')
                d=require_pdf(*files[0]);pages=[]
                try:
                    for i in range(min(d.page_count,100)):
                        p=d[i];mat=fitz.Matrix(min(180/p.rect.width,210/p.rect.height),min(180/p.rect.width,210/p.rect.height))
                        pix=p.get_pixmap(matrix=mat,alpha=False)
                        pages.append(base64.b64encode(pix.tobytes('jpeg',jpg_quality=60)).decode('ascii'))
                    data={'pages':pages,'count':d.page_count,'truncated':d.page_count>100}
                finally:d.close()
                return self.send(json.dumps(data).encode(),'application/json')
            raw,name,typ=process(files,opt)
            return self.send(raw,typ,name)
        except Exception as e:
            self.send(json.dumps({'error':str(e)},ensure_ascii=False).encode(),'application/json',status=400)

def main():
    host=os.environ.get('PDF_STUDIO_HOST','127.0.0.1');port=int(os.environ.get('PORT') or os.environ.get('PDF_STUDIO_PORT','8765'))
    server=ThreadingHTTPServer((host,port),Handler)
    url=f'http://127.0.0.1:{port}/'
    print(f'PDF Studio : http://{host}:{port} (Ctrl+C pour quitter)',flush=True)
    if os.environ.get('PDF_STUDIO_OPEN_BROWSER')=='1':
        threading.Timer(0.5,lambda:webbrowser.open(url)).start()
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:server.server_close()
if __name__=='__main__':main()
