FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PDF_STUDIO_HOST=0.0.0.0 \
    PDF_STUDIO_PORT=10000 \
    HOME=/home/pdfstudio
WORKDIR /app
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    libreoffice-writer fonts-liberation fonts-dejavu-core fonts-crosextra-carlito \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 pdfstudio
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY --chown=pdfstudio:pdfstudio server.py ./
COPY --chown=pdfstudio:pdfstudio site ./site
USER pdfstudio
EXPOSE 10000
CMD ["python", "server.py"]
