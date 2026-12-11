"""Task native dependencies, without importing either numerical runtime."""


def r_method(config):
    kind, version = config.get('kind'), config.get('schema_version')
    if kind == 'comparison' and version == 5 and config.get('mode') in ('donor_paired', 'donor_unpaired'):
        return 'propeller'
    if kind == 'integration' and version == 2:
        return config['method']


def task_native_runtime(config):
    if r_method(config):
        return 'r'
    if config.get('kind') == 'comparison' and config.get('schema_version') == 4:
        return 'microbiome'
    return 'python'
