ARG BASE_IMAGE
FROM ${BASE_IMAGE}
ARG SOURCE_MANIFEST_SHA256
LABEL io.paperassist.source-manifest=${SOURCE_MANIFEST_SHA256}
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/releaseapp
ENV PAPERASSIST_SKILLS_DIR=/releaseapp/SKILLS
ENV PAPERASSIST_STATISTICS_FIGURE_PYTHON=/opt/paperassist-bio/bin/python
WORKDIR /releaseapp
COPY backend/app ./app
COPY SKILLS ./SKILLS
COPY backend/alembic ./alembic
COPY backend/alembic.ini backend/requirements.txt ./
COPY backend/requirements-bio.lock.txt backend/requirements-bio-insights.lock.txt ./
COPY frontend/dist ./static
COPY third_party ./third_party
COPY infra/api/release_web.py infra/api/release_entry.py ./
COPY source-manifest.json ./source-manifest.json
RUN python release_entry.py requirements
USER root
RUN install -d -o paperassist -g paperassist /run/paperassist-execution
# Docker copies this ownership and mode to a new release's staging volume.
RUN install -d -m 0700 -o paperassist -g paperassist /research-staging /bio-staging /bio-insights-staging
# Bind the science subprocesses' fixed /app paths to the same bytes as the API.
RUN mkdir -p /app && for lock in requirements-bio.lock.txt requirements-bio-insights.lock.txt; do \
      if [ -f "/app/$lock" ]; then cmp "/app/$lock" "$lock" || exit 1; fi; \
      ln -f "$PWD/$lock" "/app/$lock" || exit 1; \
    done
USER paperassist
RUN "$PAPERASSIST_STATISTICS_FIGURE_PYTHON" -I -c "from matplotlib.backends.backend_agg import FigureCanvasAgg; from matplotlib.ft2font import FT2Font; assert FT2Font('/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc').get_char_index(0x4e2d)"
RUN python -m app.domain.runtime_skills
CMD ["python", "release_web.py"]
