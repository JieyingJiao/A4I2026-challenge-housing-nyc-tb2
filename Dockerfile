FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY agent ./agent
COPY server.py .
ENV PORT=8080
CMD exec adk web --host 0.0.0.0 --port ${PORT} --no-reload --allow_origins "*" .
