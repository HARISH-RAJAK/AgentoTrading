FROM python:3.12-slim
WORKDIR /app
COPY apps/ml-service/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY apps/ml-service/main.py ./
EXPOSE 4006
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "4006"]
